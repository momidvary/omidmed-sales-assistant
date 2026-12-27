import { promotionHold, readPromotionHolds } from "@/lib/sms/promotion-guard";
import { isFilterCode, filterNotice } from "@/lib/sms/receipt";
import { saveSmsResult } from "@/lib/sms/save-result";
import { getTeamContext } from "@/lib/team";
import { dailySmsSendBlock, staleDailySelection } from "@/lib/sms/daily-dismissals";
import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { addTehranDaysAtTen } from "@/lib/campaigns/constants";

// One provider call plus follow-up bookkeeping.
export const runtime = "nodejs";
export const maxDuration = 60;
import {
  meliPayamakConfigError,
  normalizeIranMobile,
  normalizeSender,
  ensureSingleSmsOptOut,
  sendTrackedSms,
  hasPanelCredentials,
  SmsProviderError,
} from "@/lib/sms/melipayamak";
import { matchesConfirmedMobile, hasLink, introLinkWarning, confirmedRetry } from "@/lib/sms/follow-up";

const allowedSources = new Set([
  "manual",
  "customer",
  "quote",
  "campaign",
  "accounting",
  "prospect_intro",
]);
const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function clean(value: unknown, maxLength = 1000) {
  return String(value ?? "").trim().slice(0, maxLength);
}

export async function POST(request: Request) {
  const supabase = await createClient();

  const { data: auth, error: authError } =
    await supabase.auth.getUser();

  if (authError || !auth.user) {
    return NextResponse.json(
      { error: "ابتدا وارد برنامه شو." },
      { status: 401 },
    );
  }

  const team = await getTeamContext();
  if (!team || team.role === "packer")
    return NextResponse.json({error:"دسترسی ارسال پیامک ندارید."}, {status:403});

  const { error: tableError } = await supabase
    .from("sms_messages")
    .select("id")
    .limit(1);

  if (tableError) {
    return NextResponse.json(
      {
        error:
          "ابتدا فایل SQL مرحله پیامک را در Supabase اجرا کن.",
      },
      { status: 503 },
    );
  }

  let body: Record<string, unknown>;

  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json(
      { error: "اطلاعات درخواست معتبر نیست." },
      { status: 400 },
    );
  }

  const customerId = clean(body.customerId, 80) || null;
  const campaignId = clean(body.campaignId, 80) || null;
  const campaignMemberId =
    clean(body.campaignMemberId, 80) || null;
  const opportunityId = clean(body.opportunityId, 80) || null;
  const rawText = clean(body.text, 1500);
  const sourceValue = clean(body.source, 30);
  const source = allowedSources.has(sourceValue)
    ? sourceValue
    : "manual";
  const isIntroduction = source === "prospect_intro";
  const retryOf = clean(body.retryOf, 80) || null;
  // Promotional text on the public line must carry the opt-out marker.
  const text =
    source === "campaign" || isIntroduction || retryOf || body.marketing === true ? ensureSingleSmsOptOut(rawText) : rawText;
  const scheduleFollowup = !retryOf && body.scheduleFollowup !== false;
  const clientRequestId = clean(body.clientRequestId, 80);

  if (!rawText || !uuidPattern.test(clientRequestId)) {
    return NextResponse.json(
      { error: "متن یا شناسه امن درخواست پیامک معتبر نیست." },
      { status: 400 },
    );
  }

  let customer: {
    id: string;
    name: string;
    phone: string | null;
    status: string;
    archived_at: string | null;
    lead_stage: string | null;
  } | null = null;

  if (customerId) {
    const { data, error } = await supabase
      .from("customers")
      .select("id,name,phone,status,archived_at,lead_stage")
      .eq("owner_id", team.ownerId)
      .eq("id", customerId)
      .single();

    if (error || !data) {
      return NextResponse.json(
        { error: "مشتری پیدا نشد." },
        { status: 404 },
      );
    }

    customer = data;
  }

  if (isIntroduction && hasLink(rawText)) {
    return NextResponse.json({ error: introLinkWarning }, { status: 400 });
  }

  if (isIntroduction && (customer?.status !== "prospect" || customer.archived_at ||
      (customer.lead_stage && customer.lead_stage !== "new") ||
      campaignId || campaignMemberId || opportunityId)) {
    return NextResponse.json({ error: "پیامک معرفی برای مشتری بالقوه در مرحلهٔ «سرنخ جدید» در دسترس است." }, { status: 400 });
  }

  const mobile = normalizeIranMobile(
    customer ? customer.phone : clean(body.mobile, 30),
  );

  if (!mobile) {
    return NextResponse.json(
      { error: "شماره موبایل معتبر نیست." },
      { status: 400 },
    );
  }

  if (!retryOf && (isIntroduction || body.fromDailyList === true || body.expectedMobile != null) &&
      !matchesConfirmedMobile(body.expectedMobile, mobile)) {
    return NextResponse.json({error:"شمارهٔ پرونده تغییر کرده است. صفحه را تازه و شماره را دوباره بررسی کنید."}, {status:409});
  }
  if (body.fromDailyList === true && (!customer || customer.archived_at || customer.status === "lost")) {
    return NextResponse.json({error:"پرونده دیگر در دسترس فروش نیست. فهرست را تازه کنید."}, {status:409});
  }

  if (retryOf) {
    if (!uuidPattern.test(retryOf) || body.confirmRetry !== true || hasLink(rawText) ||
        campaignId || campaignMemberId || opportunityId || customer?.archived_at ||
        (customer && normalizeIranMobile(customer.phone) !== mobile)) {
      return NextResponse.json({error:"شماره و متن بدون لینک را برای ارسال دوباره تأیید کنید."}, {status:400});
    }
    const { data: original, error } = await supabase.from("sms_messages")
      .select("id,customer_id,recipient,source,mode,request_success,delivery_status,provider_status,provider_rec_id,created_at,retry_of")
      .eq("owner_id",team.ownerId).eq("id",retryOf).maybeSingle();
    if (error || !original || !confirmedRetry(original, body.panelNotSent) || original.source!==source ||
        original.customer_id!==customerId || normalizeIranMobile(original.recipient)!==mobile) {
      return NextResponse.json({error:"این پیام شرایط ارسال دوباره را ندارد."},{status:409});
    }
  }
  if (body.fromDailyList === true || retryOf || isIntroduction) {
    const block = await dailySmsSendBlock(supabase, customerId, mobile);
    if (block) return NextResponse.json({ error: block.error }, { status: block.status });
    if (body.fromDailyList === true && customerId) {
      const stale = await staleDailySelection(supabase, team.ownerId, customerId, mobile, clientRequestId);
      if (stale) return NextResponse.json({error:stale.error, code:stale.code},{status:stale.status});
    }
  }

  const hold = promotionHold(await readPromotionHolds(supabase), mobile, Boolean(retryOf));
  if (hold) return NextResponse.json({error:hold}, {status:409});

  const usePanel = hasPanelCredentials();
  const configError = meliPayamakConfigError(usePanel);

  if (configError) {
    return NextResponse.json(
      { error: configError, code: "SMS_NOT_CONFIGURED" },
      { status: 503 },
    );
  }

  const sender = normalizeSender(
    process.env.MELIPAYAMAK_SENDER,
  );

  const { data: pending, error: pendingError } = await supabase
    .from("sms_messages")
    .insert({
      client_request_id: clientRequestId,
      ...(retryOf ? {retry_of:retryOf} : {}),
      customer_id: customerId,
      campaign_id: campaignId,
      campaign_member_id: campaignMemberId,
      opportunity_id: opportunityId,
      source,
      mode: "simple",
      sender,
      recipient: mobile,
      message_text: text,
      request_success: false,
      delivery_status: "unknown",
    })
    .select("id,request_success,delivery_status,provider_rec_id")
    .single();

  if (pendingError || !pending) {
    const { data: existing } = await supabase
      .from("sms_messages")
      .select("id,request_success,delivery_status,provider_rec_id")
      .eq("client_request_id", clientRequestId)
      .maybeSingle();
    if (existing) {
      return NextResponse.json(
        {
          success: existing.request_success,
          messageId: existing.id,
          duplicate: true,
          recId: existing.provider_rec_id,
          status: existing.delivery_status,
          code:
            existing.delivery_status === "unknown"
              ? "PROVIDER_RESULT_UNKNOWN"
              : "DUPLICATE_REQUEST",
        },
        { status: existing.request_success ? 200 : 409 },
      );
    }
    if (retryOf && pendingError?.code === "23505") {
      return NextResponse.json({error:"تلاش قبلی، پیام جدیدتر یا محدودیت تماس وجود دارد. دوباره نفرستید."},{status:409});
    }
    if (isIntroduction && pendingError?.code === "23505") {
      return NextResponse.json(
        { code: "PROSPECT_ALREADY_CONTACTED", error: "برای این کلینیک یا شماره قبلاً پیامک ثبت شده یا نتیجهٔ ارسال در انتظار بررسی است." },
        { status: 409 },
      );
    }
    return NextResponse.json(
      { success: false, code: "SMS_REQUEST_SAVE_FAILED", error: "ثبت امن درخواست پیامک انجام نشد." },
      { status: 503 },
    );
  }

  const send = sendTrackedSms;
  let providerResult: Awaited<ReturnType<typeof send>>;

  try {
    providerResult = await send({
      sender,
      to: mobile,
      text,
    });
  } catch (error) {
    const ambiguous = !(error instanceof SmsProviderError) || error.ambiguous;
    const providerReason =
      error instanceof SmsProviderError && !ambiguous ? error.message : "";
    await supabase
      .from("sms_messages")
      .update({
        request_success: false,
        provider_status: ambiguous ? "provider_result_unknown" : "failed",
        delivery_status: ambiguous ? "unknown" : "failed",
        error_message: ambiguous
          ? "نتیجه Provider نامشخص است؛ ارسال خودکار تکرار نشود."
          : providerReason || "Provider درخواست را نپذیرفت.",
        provider_result_unknown_at: ambiguous ? new Date().toISOString() : null,
      })
      .eq("id", pending.id);

    return NextResponse.json(
      {
        success: false,
        code: ambiguous ? "PROVIDER_RESULT_UNKNOWN" : "PROVIDER_REJECTED",
        error: ambiguous
          ? "شناسهٔ معتبر دریافت نشد. نتیجه را در پنل ملی پیامک بررسی کنید و دوباره نفرستید."
          : `سرویس پیامک درخواست را نپذیرفت${providerReason ? `: ${providerReason}` : "."}`,
      },
      { status: ambiguous ? 504 : 502 },
    );
  }

  const rejectionMessage =
    providerResult.status ||
    "سرویس ملی پیامک، ارسال را نپذیرفت.";

  const code = !providerResult.success && rejectionMessage.endsWith("(کد 11)") ? "SMS_REJECTED_11" : undefined;
  const logError = !await saveSmsResult(supabase, team.ownerId, pending.id, providerResult);

  if (!providerResult.success && isFilterCode(providerResult.status))
    return NextResponse.json({success:false, code:"PROVIDER_RESULT_UNKNOWN", error:filterNotice}, {status:409});
  if (logError) {
    return NextResponse.json(
      {
        success: providerResult.success,
        code,
        recId: providerResult.recId,
        error: providerResult.success
          ? undefined
          : rejectionMessage,
        warning: `ثبت نتیجه کامل نشد. شناسهٔ پنل ${providerResult.recId ?? "نامشخص"} را یادداشت کنید و دوباره نفرستید.`,
      },
      { status: providerResult.success ? 200 : 502 },
    );
  }

  let warning: string | undefined;
  if (providerResult.success && !isIntroduction && !retryOf) {
    const nextFollowupAt = scheduleFollowup
      ? addTehranDaysAtTen(3)
      : null;
    const { error: crmError } = await supabase.rpc("record_sms_crm_outcome", {
      p_sms_message_id: pending.id,
      p_next_followup_at: nextFollowupAt,
    });
    if (crmError) warning = "درخواست پیامک پذیرفته شد، اما ثبت پیگیری کامل نشد. پرونده را بررسی کنید و دوباره پیام نفرستید.";
  }

  return NextResponse.json(
    {
      success: providerResult.success,
      code,
      messageId: pending.id,
      recId: providerResult.recId,
      status: providerResult.status,
      warning,
      error: providerResult.success
        ? undefined
        : rejectionMessage,
      mobile,
    },
    { status: providerResult.success ? 200 : 502 },
  );
}
