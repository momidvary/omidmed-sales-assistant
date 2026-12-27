import { channels, results, type Last } from "./desk";
import { tehranDateKey } from "../finance/metrics";

export type Purchase = {
  customer_id: string;
  invoice_date: string;
  holo_creation_at: string | null;
};

const DAY = 86400000;
export const inboundTag = "شروع گفت‌وگوی ورودی";

function origin(row: Last) {
  if (!row.desk_result || row.desk_result === "unanswered") return null;
  const [label, channel, direction] = row.notes?.split(" · ") ?? [];
  if (label !== results[row.desk_result]?.label || direction !== inboundTag ||
      !Object.values(channels).includes(channel)) return null;
  return channel;
}

// A seven-day window starts at the first inbound contact, not at every
// follow-up. Later messages cannot claim the same invoice twice.
export function conversionReport(history: Last[], sales: Purchase[], now: Date) {
  const end = now.getTime();
  const watermark = sales.reduce((last, s) => {
    const at = Date.parse(s.holo_creation_at ?? "");
    return at <= end ? Math.max(last, at) : last;
  }, 0);
  const byCustomer = new Map<string, number[]>();
  for (const sale of sales) {
    const at = Date.parse(sale.holo_creation_at ?? "");
    if (!Number.isFinite(at) || at > end || sale.invoice_date !== tehranDateKey(new Date(at))) continue;
    const dates = byCustomer.get(sale.customer_id) ?? [];
    dates.push(at);
    byCustomer.set(sale.customer_id, dates);
  }
  const lastStart = new Map<string, number>();
  const entries: { id: string; channel: string; at: number; bought: boolean; complete: boolean }[] = [];
  for (const row of history.slice().sort((a,b) => Date.parse(a.followup_at)-Date.parse(b.followup_at))) {
    const channel = origin(row);
    const id = row.customer_id;
    const at = Date.parse(row.followup_at);
    if (!channel || !Number.isFinite(at) || at > end || at <= (lastStart.get(id) ?? 0) + 7 * DAY) continue;
    lastStart.set(id, at);
    if (at < end - 30 * DAY) continue;
    const until = at + 7 * DAY;
    const bought = byCustomer.get(id)?.some(t => t > at && t <= until) ?? false;
    entries.push({ id, channel, at, bought, complete: watermark >= until });
  }
  const count = (rows: typeof entries) => {
    const complete = rows.filter(e => e.complete);
    return { total: rows.length, pending: rows.length - complete.length,
      evaluated: complete.length, converted: complete.filter(e => e.bought).length };
  };
  return {
    ...count(entries), entries, watermark,
    byChannel: [...new Set(entries.map(e=>e.channel))].map(channel =>
      ({ channel, ...count(entries.filter(e=>e.channel===channel)) })),
  };
}
