import { promotionHold, readPromotionHolds } from "@/lib/sms/promotion-guard";
import { isFilterCode, filterNotice } from "@/lib/sms/receipt";
import { saveSmsResult } from "@/lib/sms/save-result";
import { matchesConfirmedMobile } from "@/lib/sms/follow-up";
import { tehranDateKey } from "@/lib/finance/metrics";
import { getTeamContext } from "@/lib/team";
import { dailySmsSendBlock, staleDailySelection } from "@/lib/sms/daily-dismissals";
import { NextResponse } from "next/server";

import { SETTLEMENT_LABELS, settlementState } from "@/lib/bank/matching";
import {
  normalizeIranMobile,
  patternSendingConfigured,
  sendPatternSms,
  SmsProviderError,
} from "@/lib/sms/melipayamak";
import {
  fillPatternText,
  patternArgs,
  patternBodyId,
  configuredPatterns, reminderConfirmed, reminderEligible,
} from "@/lib/sms/patterns";
import { createClient } from "@/lib/supabase/server";

// One provider call plus bookkeeping.
export const runtime = "nodejs";
export const maxDuration = 30;

const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export async function POST(request: Request) {
  const supabase = await createClient();
  const { data: auth, error: authError } = await supabase.auth.getUser();
  if (authError || !auth.user) {
    return NextResponse.json({ error: "ابتدا وارد برنامه شو." }, { status: 401 });
  }

  const team = await getTeamContext();
  if (!team || team.role === "packer")
    return NextResponse.json({error:"دسترسی ارسال پیامک ندارید."}, {status:403});

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "اطلاعات درخواست معتبر نیست." }, { status: 400 });
  }

  const pattern = configuredPatterns().find((item) => item.key === body.pattern);
  const customerId = String(body.customerId ?? "").trim();
  const clientRequestId = String(body.clientRequestId ?? "").trim();
  if (!pattern || !uuidPattern.test(customerId) || !uuidPattern.test(clientRequestId)) {
    return NextResponse.json({ error: "اطلاعات درخواست معتبر نیست." }, { status: 400 });
  }

  const bodyId = patternBodyId(pattern);
  if (!patternSendingConfigured() || bodyId === null) {
    return NextResponse.json(
      {
        error: `این الگو هنوز فعال نیست. کد الگو را در Vercel با نام ${pattern.envVar} و توکن را با نام MELIPAYAMAK_API_TOKEN تعریف کنید.`,
        code: "SMS_PATTERN_NOT_CONFIGURED",
      },
      { status: 503 },
    );
  }

  const values =
    body.values && typeof body.values === "object" ? (body.values as Record<string, unknown>) : {};
  const parsed = patternArgs(pattern, values);
  if ("error" in parsed) {
    return NextResponse.json({ error: parsed.error }, { status: 400 });
  }

  const { data: customer, error: customerError } = await supabase
    .from("customers")
    .select("id,phone,status,archived_at,holo_balance_amount,holo_balance_status")
    .eq("owner_id", team.ownerId)
    .eq("id", customerId)
    .single();
  if (customerError || !customer) {
    return NextResponse.json({ error: "مشتری پیدا نشد." }, { status: 404 });
  }

  if (pattern.key === "followup") {
    if (!reminderEligible(customer) || !reminderConfirmed(body.requested, body.preview, pattern)) {
      return NextResponse.json({error:"یادآوری فقط برای مشتری فعلی و با تأیید درخواست او مجاز است. الگو و پرونده را دوباره بررسی کنید."}, {status:409});
    }
    const { data: sales, error } = await supabase.from("invoices").select("id")
      .eq("owner_id", team.ownerId).eq("customer_id", customerId)
      .in("source", ["holo_agent","holo_qrp"]).gt("total_amount",0)
      .lte("invoice_date", tehranDateKey(new Date()))
      .or("holo_is_deleted.is.null,holo_is_deleted.eq.false").limit(1);
    if (error || !sales?.length) {
      return NextResponse.json({error:"سابقهٔ خرید معتبر در هلو تأیید نشد. یادآوری ارسال نشد."}, {status:error?503:409});
    }
    if (!/^(?:0|\+98)[0-9]{10}$/.test(parsed.args[1].replace(/[۰-۹٠-٩]/g, digit => String(digit.charCodeAt(0) % 16)).replace(/[ ()-]/g,""))) {
      return NextResponse.json({error:"شمارهٔ تماس شرکت را کامل وارد کنید."}, {status:400});
    }
  }

  // Holoo misses many payments, so a payment reminder goes out only for a
  // real invoice of this customer with no sign of payment anywhere.
  if (pattern.key === "payment") {
    const invoiceNumber = parsed.args[pattern.variables.findIndex((variable) => variable.fill === "invoice")];
    const { data: invoice, error: invoiceError } = await supabase
      .from("invoices")
      .select("settled_at,total_amount,cash_amount,card_amount,check_amount")
      .eq("customer_id", customerId)
      .eq("invoice_number", invoiceNumber)
      .or("holo_is_deleted.is.null,holo_is_deleted.eq.false")
      .maybeSingle();
    if (invoiceError) {
      return NextResponse.json(
        { error: "وضعیت تسویه فاکتور بررسی نشد. migration شماره 026 را در Supabase اجرا کنید." },
        { status: 503 },
      );
    }
    if (!invoice) {
      return NextResponse.json({ error: "این شماره فاکتور برای این مشتری پیدا نشد." }, { status: 400 });
    }
    const state = settlementState({
      invoice,
      customerBalance: { status: customer.holo_balance_status, amount: customer.holo_balance_amount },
    });
    if (state !== "open") {
      return NextResponse.json(
        { error: `پیامک تسویه ارسال نشد: ${SETTLEMENT_LABELS[state]}.`, code: "INVOICE_ALREADY_SETTLED" },
        { status: 409 },
      );
    }
  }

  const mobile = normalizeIranMobile(customer.phone as string | null);
  if (!mobile) {
    return NextResponse.json({ error: "شماره موبایل این مشتری معتبر نیست." }, { status: 400 });
  }

  if (!matchesConfirmedMobile(body.expectedMobile, mobile)) {
    return NextResponse.json({error:"شمارهٔ پرونده تغییر کرده است. صفحه را تازه و شماره را دوباره بررسی کنید."}, {status:409});
  }
  if (pattern.key === "followup" || body.fromDailyList === true) {
    const hold = promotionHold(await readPromotionHolds(supabase), mobile);
    if (hold) return NextResponse.json({ error: hold }, { status: 409 });
    if (customer.archived_at || customer.status === "lost")
      return NextResponse.json({error:"پرونده دیگر در دسترس فروش نیست. فهرست را تازه کنید."}, {status:409});
    const block = await dailySmsSendBlock(supabase, customerId, mobile);
    if (block) return NextResponse.json({ error: block.error }, { status: block.status });
    const stale = await staleDailySelection(supabase, team.ownerId, customerId, mobile, clientRequestId);
    if (stale) return NextResponse.json({error:stale.error, code:stale.code},{status:stale.status});
  }

  const { data: pending, error: pendingError } = await supabase
    .from("sms_messages")
    .insert({
      client_request_id: clientRequestId,
      customer_id: customerId,
      source: pattern.source,
      mode: "pattern",
      sender: "service-line",
      recipient: mobile,
      message_text: fillPatternText(pattern, parsed.args),
      request_success: false,
      delivery_status: "unknown",
    })
    .select("id")
    .single();

  if (pendingError || !pending) {
    const { data: existing } = await supabase
      .from("sms_messages")
      .select("request_success")
      .eq("client_request_id", clientRequestId)
      .maybeSingle();
    if (existing) {
      return NextResponse.json(
        existing.request_success
          ? { success: true, duplicate: true }
          : { duplicate: true, error: "این درخواست قبلاً ثبت شده است؛ برای جلوگیری از پیام تکراری دوباره ارسال نشد." },
        { status: existing.request_success ? 200 : 409 },
      );
    }
    return NextResponse.json({ error: "ثبت امن درخواست پیامک انجام نشد." }, { status: 503 });
  }

  try {
    const result = await sendPatternSms({ bodyId, to: mobile, args: parsed.args });
    const logError = !await saveSmsResult(supabase, team.ownerId, pending.id, result);
    if (!result.success && isFilterCode(result.status))
      return NextResponse.json({success:false, code:"PROVIDER_RESULT_UNKNOWN", error:filterNotice}, {status:409});

    return NextResponse.json(
      result.success
        ? {
            success: true,
            recId: result.recId,
            warning: logError ? "پیام به سرویس ارسال شد، اما ثبت سابقه در برنامه انجام نشد." : undefined,
          }
        : { error: `ملی پیامک ارسال را نپذیرفت: ${result.status}` },
      { status: result.success ? 200 : 502 },
    );
  } catch (error) {
    const ambiguous = !(error instanceof SmsProviderError) || error.ambiguous;
    const reason = error instanceof SmsProviderError && !ambiguous ? error.message : "";
    await supabase
      .from("sms_messages")
      .update({
        provider_status: ambiguous ? "provider_result_unknown" : "failed",
        delivery_status: ambiguous ? "unknown" : "failed",
        error_message: ambiguous
          ? "نتیجه Provider نامشخص است؛ ارسال خودکار تکرار نشود."
          : reason || "Provider درخواست را نپذیرفت.",
        provider_result_unknown_at: ambiguous ? new Date().toISOString() : null,
      })
      .eq("id", pending.id);

    return NextResponse.json(
      {
        error: ambiguous
          ? "نتیجه ارسال مشخص نشد؛ برای جلوگیری از پیام تکراری دوباره ارسال نکنید."
          : `سرویس پیامک درخواست را نپذیرفت${reason ? `: ${reason}` : "."}`,
      },
      { status: ambiguous ? 504 : 502 },
    );
  }
}
