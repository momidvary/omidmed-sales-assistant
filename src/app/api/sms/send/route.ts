import { dailySmsSendBlock } from "@/lib/sms/daily-dismissals";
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
  sendSimpleSms,
  sendTrackedSms,
  hasPanelCredentials,
  SmsProviderError,
} from "@/lib/sms/melipayamak";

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
  // Promotional text on the public line must carry the opt-out marker.
  const text =
    source === "campaign" || isIntroduction || body.marketing === true ? ensureSingleSmsOptOut(rawText) : rawText;
  const scheduleFollowup = body.scheduleFollowup !== false;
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

  if (isIntroduction && (customer?.status !== "prospect" || customer.archived_at ||
      (customer.lead_stage && customer.lead_stage !== "new") ||
      campaignId || campaignMemberId || opportunityId)) {
    return NextResponse.json({ error: "پیامک معرفی برای مشتری بالقوه در مرحلهٔ «سرنخ جدید» در دسترس است." }, { status: 400 });
  }

  const mobile = normalizeIranMobile(
    customer?.phone || clean(body.mobile, 30),
  );

  if (!mobile) {
    return NextResponse.json(
      { error: "شماره موبایل معتبر نیست." },
      { status: 400 },
    );
  }

  if (body.fromDailyList === true) {
    const block = await dailySmsSendBlock(supabase, customerId, mobile);
    if (block) return NextResponse.json({ error: block.error }, { status: block.status });
  }

  const track = isIntroduction || source === "manual" ||
    (source === "customer" && body.fromDailyList !== true);
  const usePanel = track && hasPanelCredentials();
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
      customer_id: customerId,
      campaign_id: campaignId,
      campaign_member_id: campaignMemberId,
      opportunity_id: opportunityId,
      source,
      mode: usePanel ? "simple" : "multiple",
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

  const send = track ? sendTrackedSms : sendSimpleSms;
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

  const { error: logError } = await supabase
    .from("sms_messages")
    .update({
      provider_rec_id: providerResult.recId,
      request_success: providerResult.success,
      provider_status: providerResult.status || null,
      delivery_status: providerResult.success
        ? "accepted"
        : "rejected",
      error_message: providerResult.success
        ? null
        : rejectionMessage,
      sent_at: new Date().toISOString(),
    })
    .eq("id", pending.id)
    .select("id")
    .single();

  if (logError) {
    return NextResponse.json(
      {
        success: providerResult.success,
        recId: providerResult.recId,
        error: providerResult.success
          ? undefined
          : rejectionMessage,
        warning:
          "پیام به سرویس ارسال شد، اما ثبت سابقه در برنامه انجام نشد.",
      },
      { status: providerResult.success ? 200 : 502 },
    );
  }

  if (providerResult.success && !isIntroduction) {
    const nextFollowupAt = scheduleFollowup
      ? addTehranDaysAtTen(3)
      : null;
    await supabase.rpc("record_sms_crm_outcome", {
      p_sms_message_id: pending.id,
      p_next_followup_at: nextFollowupAt,
    });
  }

  return NextResponse.json(
    {
      success: providerResult.success,
      messageId: pending.id,
      recId: providerResult.recId,
      status: providerResult.status,
      error: providerResult.success
        ? undefined
        : rejectionMessage,
      mobile,
    },
    { status: providerResult.success ? 200 : 502 },
  );
}
