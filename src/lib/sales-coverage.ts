import { tehranDateKey } from "./finance/metrics";
import { predictNeed } from "./sales/purchase-timing";
import { inferPackLines, identifyProducts, isReorderUnit, productFamily, reorderUnitKey, unitOrders, type ItemPurchase } from "./sales/reorder-unit";
import { DAILY_SMS_TARGETS, exclusionReason, rankSmsTargets, rfmScores, salesThresholds, salesTrend, scoreSmsTarget, type TargetCustomer } from "./sales/sms-targets";

export type CoverageInvoice = { id: string; customer_id: string; invoice_date: string; total_amount: number | string; created_at?: string | null };
export type CoverageItem = { invoice_id: string; product_name: string | null; holo_article_code?: string | null; quantity: number | string | null };
export type CoverageCustomer = { id: string; name: string; reorder_unit?: unknown };
export type CoverageSnapshot = { day: string; at?: string; items: {customerId: string; product?: { key: string; label: string } | null}[] };
export type CoverageTouch = { customerId: string; at: string; channel: "sms" | "followup"; outcome?: string | null };
export type CoverageInput = {
  start: string;
  end: string;
  invoices: CoverageInvoice[];
  items: CoverageItem[];
  customers?: CoverageCustomer[];
  snapshots: CoverageSnapshot[];
  /** Null when the history of qualifying contacts could not be read. */
  touches: CoverageTouch[] | null;
};
export type CoverageEvent = {
  customerId: string; name: string; day: string; product: string; key: string; previousDay: string;
  observed: "covered" | "missed" | "unknown";
  evaluable: boolean;
  observedDay: string | null; observedProductDay: string | null;
  replayDay: string | null; replayProductDay: string | null;
  touchDay: string | null; touchChannel: CoverageTouch["channel"] | null;
  touchAfterViewDay: string | null; earlyFeedbackDay: string | null;
};
export type CoverageReport = {
  start: string; end: string; events: CoverageEvent[]; evaluable: number; covered: number; missed: number; unknown: number;
  replayed: number; contacted: number | null; snapshotDays: number; windowDays: number; repeatCustomers: number;
};
const DAY_MS = 86_400_000;

function shift(day: string, offset: number) {
  return new Date(Date.parse(day + "T00:00:00Z") + offset * DAY_MS).toISOString().slice(0, 10);
}
function add<K, T>(map: Map<K, T[]>, key: K, value: T) {
  const values = map.get(key);
  if (values) values.push(value);
  else map.set(key, [value]);
}

/** Same grouping as the forecast, so "the same product" means the same here. */
const productKey = (key: string) => productFamily(key)?.key ?? key;

type History = { invoices: CoverageInvoice[]; items: ItemPurchase[] };

function customerHistory(input: CoverageInput) {
  const history = new Map<string, History>();
  const invoices = new Map<string, CoverageInvoice>();
  for (const invoice of input.invoices) {
    if (!invoice.customer_id || invoice.invoice_date > input.end) continue;
    invoices.set(invoice.id, invoice);
    const group = history.get(invoice.customer_id) ?? { invoices: [], items: [] };
    group.invoices.push(invoice);
    history.set(invoice.customer_id, group);
  }
  for (const row of input.items) {
    const invoice = invoices.get(row.invoice_id);
    if (!invoice || !row.product_name) continue;
    const quantity = Number(row.quantity);
    if (!Number.isFinite(quantity) || quantity <= 0) continue;
    history.get(invoice.customer_id)!.items.push({ invoiceId: invoice.id, product: row.product_name,
      date: invoice.invoice_date, articleCode: row.holo_article_code, quantity });
  }
  return history;
}

/** Morning reconstruction: even the sale that occurred later that day is hidden.
 * Mutable CRM facts (phone, VIP, snooze, current kit/stock, quotes) are not historical evidence.
 * Treat every past buyer as reachable and do not invent sends or contact cooldowns. */
function replayDay(day: string, history: Map<string, History>) {
  const now = new Date(day + "T08:00:00+03:30");
  const invoices: CoverageInvoice[] = [];
  const customers: TargetCustomer[] = [];
  const predictions = new Map<string, ReturnType<typeof predictNeed>>();
  // The live loader orders customers by ID before stable score/amount tie breaks.
  for (const id of [...history.keys()].sort()) {
    const group = history.get(id)!;
    const past = group.invoices.filter(i => i.invoice_date < day &&
      (!i.created_at || Date.parse(i.created_at) <= now.getTime()));
    if (!past.length) continue;
    invoices.push(...past);
    const dates = past.map(i => i.invoice_date);
    const last = dates.reduce((a, b) => a > b ? a : b);
    customers.push({ id, name: id, status: "active", priority: "normal", archived_at: null,
      next_followup_at: null, phone: null, purchase_count: past.length,
      total_sales: past.reduce((sum, i) => sum + Number(i.total_amount), 0), avg_purchase_gap_days: null,
      days_since_last_purchase: Math.round((Date.parse(day) - Date.parse(last)) / DAY_MS) });
    const pastIds = new Set(past.map(i => i.id));
    predictions.set(id, predictNeed({ now, invoiceDates: dates, items: group.items.filter(i => pastIds.has(i.invoiceId!)) }));
  }
  const rfm = rfmScores(invoices, now);
  const trends = salesTrend(invoices, now);
  const context = { ...salesThresholds(customers), now };
  const candidates = customers.map(c => {
    const timing = predictions.get(c.id);
    const signals = { lastSmsAt: null, lastContactAt: null, wantsPrice: false, unpaidInvoice: false,
      topProduct: null, timing, rfm: rfm.get(c.id), ...(trends.get(c.id) ?? {recentSales: 0, previousSales: 0}) };
    const target = scoreSmsTarget(c, signals, context);
    return exclusionReason(c, signals, true, now, target?.kind, timing) ? null : target;
  });
  return new Map(rankSmsTargets(candidates, DAILY_SMS_TARGETS).map(target => [target.customer.id,
    target.kind === "reorder" ? predictions.get(target.customer.id)?.productKey ?? null : null]));
}

type Repeat = Pick<CoverageEvent, "customerId" | "name" | "day" | "product" | "key" | "previousDay">;

function repeatsForCustomer(customerId: string, group: History, customer: CoverageCustomer | undefined, start: string, end: string) {
  const events: Repeat[] = [];
  const unit = customer?.reorder_unit;
  if (unit != null && !isReorderUnit(unit)) return events;
  // A recipe defines what constitutes this customer's repeat in the reporting cohort.
  // It is never passed into a historical prediction. Collapse invoices to product/order days.
  const orderDays = [...new Set(group.items.filter(i => i.date >= start && i.date <= end).map(i => i.date))];
  for (const day of orderDays) {
    const goods = identifyProducts(group.items.filter(i => i.date <= day));
    const previous = new Map<string, string>();
    const ordered = new Map<string, string>();
    if (unit) {
      const days = unitOrders(goods, unit);
      if (!days.has(day)) continue;
      const key = reorderUnitKey(unit);
      ordered.set(key, unit.label);
      const past = [...days.keys()].filter(d => d < day).sort().at(-1);
      if (past) previous.set(key, past);
    } else {
      for (const item of inferPackLines(goods)) {
        const key = productKey(item.key);
        if (item.date === day) ordered.set(key, productFamily(item.key)?.label ?? item.product);
        else if (item.date > (previous.get(key) ?? "")) previous.set(key, item.date);
      }
    }
    for (const [key, product] of ordered) {
      const previousDay = previous.get(key);
      if (previousDay) events.push({ customerId, name: customer?.name ?? customerId, day, product, key, previousDay });
    }
  }
  return events;
}

/** Each denominator unit is a repeat of the same product/recipe, customer and day.
 * A general appearance or touch can cover several purchased items. Product coverage is tracked separately.
 * Absence applies only to captured lists, and only if every eligible local day has a capture. */
export function evaluateSalesCoverage(input: CoverageInput): CoverageReport {
  const {start, end} = input;
  const isDay = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s) && Number.isFinite(Date.parse(s)) && shift(s, 0) === s;
  if (!isDay(start) || !isDay(end) || end < start || end > shift(start, 6)) throw new Error("بازه گزارش باید یک تا هفت روز باشد.");
  const history = customerHistory(input);
  const customers = new Map(input.customers?.map(c => [c.id, c]));
  const repeats = [...history].flatMap(([id, group]) => repeatsForCustomer(id, group, customers.get(id), start, end));
  const firstDay = shift(start, -7);
  const snapshots = new Map<string, CoverageSnapshot[]>();
  for (const view of input.snapshots) {
    if (view.day >= firstDay && view.day < end) add(snapshots, view.day, view);
  }
  const touches = new Map<string, (CoverageTouch & { day: string; time: number })[]>();
  for (const touch of input.touches ?? []) {
    const time = Date.parse(touch.at);
    if (!Number.isFinite(time)) continue;
    const day = tehranDateKey(new Date(time));
    if (day >= firstDay && day < end) add(touches, touch.customerId, {...touch, day, time});
  }
  for (const contacts of touches.values()) contacts.sort((a, b) => a.time - b.time);
  const replay = new Map<string, ReturnType<typeof replayDay>>();
  const events = repeats.map((event): CoverageEvent => {
    const since = shift(event.day, -7);
    const from = since > event.previousDay ? since : shift(event.previousDay, 1);
    let complete = from < event.day;
    let observedDay = null, observedProductDay = null, replayedDay = null, replayProductDay = null;
    let firstViewTime = Infinity;
    for (let day = from; day < event.day; day = shift(day, 1)) {
      const views = snapshots.get(day);
      if (!views) complete = false;
      for (const view of views ?? []) {
        const items = view.items.filter(i => i.customerId === event.customerId);
        if (!items.length) continue;
        observedDay ??= day;
        if (items.some(i => i.product && productKey(i.product.key) === event.key)) observedProductDay ??= day;
        const time = view.at ? Date.parse(view.at) : NaN;
        if (Number.isFinite(time)) firstViewTime = Math.min(firstViewTime, time);
      }
      if (!replay.has(day)) replay.set(day, replayDay(day, history));
      const list = replay.get(day)!;
      if (list.has(event.customerId)) replayedDay ??= day;
      if (list.get(event.customerId) === event.key) replayProductDay ??= day;
    }
    const contacts = (touches.get(event.customerId) ?? []).filter(t => t.day >= from && t.day < event.day);
    const contact = contacts[0];
    return { ...event, evaluable: from < event.day, observed: observedDay ? "covered" : complete ? "missed" : "unknown",
      observedDay, observedProductDay, replayDay: replayedDay, replayProductDay, touchDay: contact?.day ?? null,
      touchChannel: contact?.channel ?? null,
      touchAfterViewDay: contacts.find(t => t.time > firstViewTime)?.day ?? null,
      earlyFeedbackDay: contacts.find(t => t.outcome === "stock_remaining")?.day ?? null };
  }).sort((a,b) => a.day.localeCompare(b.day) || a.customerId.localeCompare(b.customerId) || a.key.localeCompare(b.key));
  return { start, end, events, repeatCustomers: new Set(events.map(e => e.customerId)).size,
    evaluable: events.filter(e => e.evaluable).length,
    covered: events.filter(e => e.observed === "covered").length,
    missed: events.filter(e => e.observed === "missed").length,
    unknown: events.filter(e => e.observed === "unknown").length,
    replayed: events.filter(e => e.replayDay).length,
    contacted: input.touches === null ? null : events.filter(e => e.touchDay).length,
    snapshotDays: snapshots.size, windowDays: Math.round((Date.parse(end) - Date.parse(firstDay)) / DAY_MS) };
}

/** One exposure per customer per selected week, in the first non-empty
 * top 20 of each Tehran day. A same-day invoice may predate the view.
 * Count only complete seven-day outcomes, never a partial week as failure.
 */
export function observedPrecision(
  snapshots: CoverageSnapshot[], invoices: CoverageInvoice[],
  start: string, end: string, today: string,
) {
  const firstView = new Map<string, CoverageSnapshot>();
  for (const view of snapshots) {
    if (view.day < start || view.day > end || !view.items.length) continue;
    const existing = firstView.get(view.day);
    if (!existing || Date.parse(view.at!) < Date.parse(existing.at!)) firstView.set(view.day, view);
  }
  const first = new Map<string, string>();
  for (const day of [...firstView.keys()].sort()) {
    for (const item of firstView.get(day)!.items.slice(0, DAILY_SMS_TARGETS)) {
      if (!first.has(item.customerId)) first.set(item.customerId, day);
    }
  }
  const purchases = new Map<string, string[]>();
  let lastInvoice = "";
  for (const row of invoices) {
    if (!(Number(row.total_amount) > 0) || row.invoice_date > today) continue;
    if (row.invoice_date > lastInvoice) lastInvoice = row.invoice_date;
    if (first.has(row.customer_id)) add(purchases, row.customer_id, row.invoice_date);
  }
  let buyers = 0, pending = 0;
  for (const [id, day] of first) {
    const until = shift(day, 7);
    if (until >= today || until > lastInvoice) { pending++; continue; }
    if (purchases.get(id)?.some(date => date > day && date <= until)) buyers++;
  }
  return { buyers, pending, evaluated: first.size - pending, days: firstView.size };
}
