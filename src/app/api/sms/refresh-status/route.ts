import { NextResponse } from "next/server";

import { createClient } from "@/lib/supabase/server";
import { checkMeliPayamakDelivery, checkSingleDelivery } from "@/lib/sms/melipayamak-delivery";
import { validReceipt } from "@/lib/sms/receipt";

// Polls the provider in batches of 100 over every pending message, so the
// work grows with history and needs an explicit ceiling.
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
  const message = query.get("message");
  if (message !== null && !/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(message)) {
    return NextResponse.json({ error: "شناسهٔ پیام معتبر نیست." }, { status: 400 });
  }
  const rows: MessageRow[] = [];
  let untracked = 0;
  const pageSize = 500;
  for (let offset = 0; ; offset += pageSize) {
    const pending = supabase
      .from("sms_messages")
      .select("id,provider_rec_id,request_success")
      .in("delivery_status", ["accepted", "unknown"]);
    if (message) pending.eq("id", message);
    if (query.get("source") === "prospect_intro") pending.eq("source", "prospect_intro");
    const { data, error } = await pending
      .order("created_at", { ascending: true })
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
      else if (row.request_success) rows.push({ id: row.id, provider_rec_id: row.provider_rec_id });
    }
    if (page.length < pageSize) break;
  }

  if (!rows.length) {
    return NextResponse.json({
      success: true,
      checked: 0,
      untracked,
      delivered: 0,
      undelivered: 0,
      pending: 0,
    });
  }

  const statuses: Awaited<ReturnType<typeof checkMeliPayamakDelivery>> = [];

  try {
    if (message || rows.length === 1) {
      statuses.push(await checkSingleDelivery(rows[0].provider_rec_id));
    } else {
      for (let index = 0; index < rows.length; index += 100) {
        statuses.push(
          ...(await checkMeliPayamakDelivery(
            rows.slice(index, index + 100).map((row) => row.provider_rec_id),
          )),
        );
      }
    }
  } catch (error) {
    const reason = error instanceof Error && /^[آ-ی]/.test(error.message) ? error.message.slice(0, 200) : "";
    return NextResponse.json(
      {
        error: `بررسی وضعیت تحویل انجام نشد${reason ? `: ${reason}` : "."}`,
        code: "SMS-STATUS-PROVIDER",
      },
      { status: 502 },
    );
  }

  const statusMap = new Map(statuses.map((status) => [status.recId, status]));
  const updateErrors: string[] = [];

  for (let index = 0; index < rows.length; index += 10) {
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
            provider_status: providerStatus,
            error_message:
              status.deliveryStatus === "undelivered"
                ? providerStatus
                : null,
          })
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
    untracked,
    delivered,
    undelivered,
    pending: statuses.length - delivered - undelivered,
  });
}
