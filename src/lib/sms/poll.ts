import type { SupabaseClient } from "@supabase/supabase-js";
import { checkSingleDelivery } from "./melipayamak-delivery";
import { validReceipt } from "./receipt";

// Status requests only. A check may fail, a send is never retried here.
// Claim due rows before contacting the panel so concurrent tabs and the
// Holoo sync do not poll the same messages together.
export async function pollRecentReceipts(
  db: SupabaseClient,
  owner: string,
  budgetMs = 18000,
) {
  const started = Date.now();
  const iso = (age: number) => new Date(started - age).toISOString();
  const due =
    "delivery_checked_at.is.null,delivery_checked_at.lt." + iso(30 * 60_000);
  const { data: pending, error } = await db
    .from("sms_messages")
    .select("id,provider_rec_id")
    .eq("owner_id", owner)
    .eq("request_success", true)
    .in("delivery_status", ["accepted", "unknown"])
    .not("provider_rec_id", "is", null)
    .gte("created_at", iso(7 * 86400000))
    .lte("created_at", iso(10 * 60_000))
    .or(due)
    .order("delivery_checked_at", { ascending: true, nullsFirst: true })
    .order("created_at", { ascending: false })
    .limit(48);
  if (error) throw new Error("Cannot read pending receipts");
  const rows = (pending ?? []).filter((row) =>
    validReceipt(row.provider_rec_id),
  );
  const stats = {
    checked: 0,
    delivered: 0,
    undelivered: 0,
    pending: 0,
    errors: 0,
  };
  for (let i = 0; i < rows.length && Date.now() - started < budgetMs; i += 4) {
    const { data: claimed, error: lockError } = await db
      .from("sms_messages")
      .update({ delivery_checked_at: iso(0) })
      .eq("owner_id", owner)
      .or(due)
      .in(
        "id",
        rows.slice(i, i + 4).map((r) => r.id),
      )
      .eq("request_success", true)
      .in("delivery_status", ["accepted", "unknown"])
      .select("id,provider_rec_id");
    if (lockError) throw new Error("Cannot reserve pending receipts");
    await Promise.all(
      (claimed ?? []).map(async (row) => {
        try {
          const status = await checkSingleDelivery(row.provider_rec_id, 5500);
          const label = `${status.label} (کد ${status.code})`;
          const { data, error: writeError } = await db
            .from("sms_messages")
            .update({
              provider_status: label,
              delivery_status: status.deliveryStatus,
              error_message:
                status.deliveryStatus === "undelivered" ? label : null,
            })
            .eq("id", row.id)
            .eq("owner_id", owner)
            .eq("provider_rec_id", status.recId)
            .in("delivery_status", ["accepted", "unknown"])
            .select("id");
          if (writeError) throw writeError;
          if (!data?.length) return;
          stats.checked++;
          stats[
            status.deliveryStatus === "accepted"
              ? "pending"
              : status.deliveryStatus
          ]++;
        } catch {
          stats.errors++;
        }
      }),
    );
    if (stats.errors >= 4 && !stats.checked) break;
  }
  return stats;
}
