import { NextResponse } from "next/server";

import { createClient } from "@/lib/supabase/server";
import { checkSingleDelivery } from "@/lib/sms/melipayamak-delivery";
import { deliveryLabel, validReceipt } from "@/lib/sms/receipt";
import { pollRecentReceipts } from "@/lib/sms/poll";
import { getTeamContext } from "@/lib/team";

// Bound work per click and use direct receipt checks even when the console token is stale.
export const runtime = "nodejs";
export const maxDuration = 60;

type MessageRow = {
  id: string;
  provider_rec_id: string;
};

export async function POST(request: Request) {
  const supabase = await createClient();
  const { data: auth, error: authError } = await supabase.auth.getUser();

  if (authError || !auth.user) {
    return NextResponse.json(
      { error: "ابتدا وارد برنامه شو." },
      { status: 401 },
    );
  }

  const query = new URL(request.url).searchParams;
  const team = await getTeamContext();
  if (!team || team.role === "packer")
    return NextResponse.json({ error: "دسترسی ندارید." }, { status: 403 });
  if (query.get("recent") === "1") {
    try {
      return NextResponse.json({
        success: true,
        ...(await pollRecentReceipts(supabase, team.ownerId)),
      });
    } catch {
      return NextResponse.json(
        { error: "بررسی خودکار گزارش کامل نشد." },
        { status: 503 },
      );
    }
  }
  const message = query.get("message");
  if (
    message !== null &&
    !/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(message)
  ) {
    return NextResponse.json(
      { error: "شناسهٔ پیام معتبر نیست." },
      { status: 400 },
    );
  }
  async function currentLabel() {
    if (!message || !team) return undefined;
    const { data } = await supabase.from("sms_messages")
      .select("request_success,delivery_status,provider_rec_id,provider_status")
      .eq("owner_id",team.ownerId).eq("id",message).maybeSingle();
    if (!data) return "پیام پیدا نشد. صفحه را تازه کنید.";
    return deliveryLabel(data) + (data.provider_status?.includes("(کد 100)") ? " · کد ۱۰۰، ممکن است پیام رسیده باشد. دوباره نفرستید." : "");
  }
  const rows: MessageRow[] = [];
  let untracked = 0;
  const pageSize = 500;
  for (let offset = 0; ; offset += pageSize) {
    const pending = supabase
      .from("sms_messages")
      .select("id,provider_rec_id,request_success")
      .eq("owner_id",team.ownerId)
      .in("delivery_status", ["accepted", "unknown"]);
    if (message) pending.eq("id", message);
    if (query.get("source") === "prospect_intro")
      pending.eq("source", "prospect_intro");
    const { data, error } = await pending
      .order("delivery_checked_at", { ascending: true, nullsFirst: true })
      .order("created_at", { ascending: false })
      .order("id")
      .range(offset, offset + pageSize - 1);

    if (error) {
      return NextResponse.json(
        { error: "خواندن وضعیت پیامک‌ها انجام نشد.", code: "SMS-STATUS-READ" },
        { status: 500 },
      );
    }
    const page = data ?? [];
    for (const row of page) {
      if (!validReceipt(row.provider_rec_id)) untracked++;
      else if (row.request_success)
        rows.push({ id: row.id, provider_rec_id: row.provider_rec_id });
    }
    if (page.length < pageSize) break;
  }

  if (!rows.length) {
    return NextResponse.json({
      success: true,
      checked: 0,
      label: await currentLabel(),
      untracked,
      delivered: 0,
      undelivered: 0,
      pending: 0,
    });
  }

  const statuses: Awaited<ReturnType<typeof checkSingleDelivery>>[] = [];
  const start = Date.now();
  let errors = 0;
  let attempted = 0;
  for (
    let i = 0;
    i < Math.min(rows.length, 48) && Date.now() - start < 32000;
    i += 4
  ) {
    const batch = rows.slice(i, i + 4);
    attempted += batch.length;
    const checks = await Promise.allSettled(
      batch.map((r) =>
        checkSingleDelivery(r.provider_rec_id, message ? 12000 : 5500),
      ),
    );
    for (const result of checks) {
      if (result.status === "fulfilled") statuses.push(result.value);
      else errors++;
    }
    if (errors >= 4 && !statuses.length) break;
  }
  if (!statuses.length) {
    return NextResponse.json(
      {
        error:
          "گزارش معتبری دریافت نشد. وضعیت‌ها حفظ شدند. بعداً استعلام بگیرید.",
      },
      { status: 502 },
    );
  }
  const remaining = rows.length - attempted;
  const statusMap = new Map(statuses.map((status) => [status.recId, status]));
  const updateErrors: string[] = [];

  for (let index = 0; index < attempted; index += 10) {
    const chunk = rows.slice(index, index + 10);
    const results = await Promise.all(
      chunk.map(async (row) => {
        const status = statusMap.get(row.provider_rec_id);
        if (!status) return null;

        const providerStatus = status.code
          ? `${status.label} (کد ${status.code})`
          : status.label;

        const { error: updateError } = await supabase
          .from("sms_messages")
          .update({
            delivery_status: status.deliveryStatus,
            delivery_checked_at: new Date().toISOString(),
            provider_status: providerStatus,
            error_message:
              status.deliveryStatus === "undelivered" ? providerStatus : null,
          })
          .eq("owner_id",team.ownerId)
          .eq("id", row.id)
          .eq("provider_rec_id", row.provider_rec_id)
          .in("delivery_status", ["accepted", "unknown"]);

        return updateError?.message ?? null;
      }),
    );

    updateErrors.push(
      ...results.filter((message): message is string => Boolean(message)),
    );
  }

  if (updateErrors.length) {
    return NextResponse.json(
      {
        error: "بخشی از وضعیت‌ها دریافت شد، اما ثبت کامل انجام نشد.",
        code: "SMS-STATUS-SAVE",
      },
      { status: 500 },
    );
  }

  const delivered = statuses.filter(
    (status) => status.deliveryStatus === "delivered",
  ).length;
  const undelivered = statuses.filter(
    (status) => status.deliveryStatus === "undelivered",
  ).length;

  return NextResponse.json({
    success: true,
    checked: statuses.length,
    label: await currentLabel(),
    errors,
    remaining,
    untracked,
    delivered,
    undelivered,
    pending: statuses.length - delivered - undelivered,
  });
}
