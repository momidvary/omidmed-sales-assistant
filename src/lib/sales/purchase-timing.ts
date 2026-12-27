// Predicts when a customer will need to buy again. Pure: callers pass the
// customer's invoice dates and line items.
//
// Customer stock counts and a known reorder point take precedence over:
// - product run-out: from how much of a product they buy and how fast it is
//   used up, with partial scaling for changes in quantity;
// - purchase cycle: the median gap between purchase days, which one unusual
//   gap does not distort the way an average does.

import { tehranDateKey } from "@/lib/finance/metrics";
import { INFERRED_PACK, inferPackLines, needlePackSize, identifyProducts, productFamily, reorderUnitKey, unitOrders, type ItemPurchase, type ReorderUnit } from "./reorder-unit";
export type { ItemPurchase } from "./reorder-unit";

const DAY_MS = 86_400_000;
const MIN_INTERVAL_DAYS = 7;
const MAX_INTERVAL_DAYS = 365;
/** Reference interval for a first-purchase check-in when no repeat cycle is known. */
export const SINGLE_PURCHASE_DAYS = 60;
/** Gaps within this share of the median make a customer "regular". */
const REGULAR_SPREAD = 0.35;
/** A product not bought within this long before the last purchase is ignored. */
const STALE_PRODUCT_DAYS = 180;
/** Share of a product's interval an order may come early without it. */
const RUN_OUT_GRACE = 0.15;
/** An estimate from purchases is rarely exact to the day, so the reminder starts early. */
const ESTIMATE_LEAD_DAYS = 10;
/** With a real stock count the run-out date is known well enough to wait. */
const STOCK_LEAD_DAYS = 4;
/** A bigger order lasts longer, but in a year of repeat orders not in full proportion. */
const QUANTITY_WEIGHT = 0.5;
const RECENT_PURCHASE_DAYS = 180;

export type NeedBasis = "stock" | "product" | "cycle" | "single";

export type NeedPrediction = {
  basis: NeedBasis;
  /** Days a purchase is expected to last. */
  intervalDays: number;
  /** Share of the interval already used: 1 means due today. */
  progress: number;
  daysSinceLast: number;
  /** Days until the predicted need date (negative when it has passed). */
  daysToDue: number;
  regular: boolean;
  /** Product the prediction is about (product basis). */
  product: string | null;
  productKey?: string;
  intervals?: number;
  errorDays?: number | null;
  leadDays?: number;
  reorderAt?: number;
  /** Distinct purchase days in the last 180 days, of any product. */
  recentPurchases?: number;
  /** Distinct purchase days in the last 90 days. */
  activeDays?: number;
  /** Whether this forecast is specific to the customer's chosen unit. */
  configuredUnit?: boolean;
  nextWeekEvidence?: { hits: number; comparable: number };
};

function dayIndex(date: string) {
  return Math.floor(Date.parse(`${date.slice(0, 10)}T00:00:00Z`) / DAY_MS);
}

function median(values: number[]) {
  const sorted = values.slice().sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

function clampInterval(days: number) {
  return Math.min(MAX_INTERVAL_DAYS, Math.max(MIN_INTERVAL_DAYS, Math.round(days)));
}

/** Median gap between distinct purchase days, and whether the gaps are steady. */
export function purchaseCycle(invoiceDates: string[]) {
  const days = [...new Set(invoiceDates.map(dayIndex))].sort((a, b) => a - b);
  const gaps = days.slice(1).map((day, index) => day - days[index]);
  if (!gaps.length) return null;
  const mid = median(gaps);
  // Median absolute deviation: robust measure of how much the gaps vary.
  const spread = median(gaps.map((gap) => Math.abs(gap - mid)));
  return {
    medianDays: clampInterval(mid),
    regular: gaps.length >= 2 && mid > 0 && spread / mid <= REGULAR_SPREAD,
    purchases: days.length,
  };
}

type Order = [day: number, quantity: number];

function stockTiming(unit: ReorderUnit, orders: Order[], today: number): NeedPrediction | null {
  const threshold = unit.reorderAt;
  if (threshold === undefined || !unit.stockCounts?.length) return null;
  const counts = unit.stockCounts.map(count => ({ day: dayIndex(count.date), quantity: count.quantity }))
    .filter(count => count.day <= today).sort((a, b) => a.day - b.day);
  const latest = counts.at(-1);
  if (!latest) return null;
  const previous = counts.at(-2);
  const receipts = orders.filter(([day]) => day > latest.day);
  let dueDay = latest.day;
  let fromDay = latest.day;

  // A count at/below the threshold is actionable even without a known rate.
  if (latest.quantity > threshold || receipts.length) {
    if (!previous) return null;
    const span = latest.day - previous.day;
    // Counts include all receipts on the count day.
    const received = orders.reduce((sum, [day, qty]) =>
      day > previous.day && day <= latest.day ? sum + qty : sum, 0);
    const used = previous.quantity + received - latest.quantity;
    if (used <= 0) return null;
    // Keep the rate as a fraction to avoid rounding a whole-day forecast up a day.
    let balanceTimesSpan = latest.quantity * span;
    let balanceDay = latest.day;
    for (const [day, quantity] of receipts) {
      balanceTimesSpan = Math.max(0, balanceTimesSpan - (day - balanceDay) * used) + quantity * span;
      balanceDay = day;
    }
    const remaining = Math.max(0, balanceTimesSpan - threshold * span);
    dueDay = balanceDay + Math.ceil(remaining / used);
    if (!Number.isFinite(new Date(dueDay * DAY_MS).getTime())) return null;
    fromDay = receipts.length ? balanceDay : previous.day;
  }
  const intervalDays = Math.max(1, dueDay - fromDay);
  const daysToDue = dueDay - today;
  return {
    basis: "stock", intervalDays, daysToDue, progress: 1 - daysToDue / intervalDays,
    daysSinceLast: today - fromDay, regular: false, product: unit.label,
    productKey: reorderUnitKey(unit), reorderAt: threshold, leadDays: unit.leadDays ?? STOCK_LEAD_DAYS,
  };
}

function intervalFor(orders: Order[], weight = 1) {
  const quantity = orders[orders.length - 1][1];
  const same: number[] = [];
  const scaled: number[] = [];
  for (let i = 1; i < orders.length; i++) {
    const [day, previousQuantity] = orders[i - 1];
    const gap = orders[i][0] - day;
    if (previousQuantity === quantity) same.push(gap);
    scaled.push(gap * (quantity / previousQuantity) ** weight);
  }
  const gaps = weight === 1 && same.length >= 2 ? same : scaled;
  const typical = median(gaps);
  return {
    intervalDays: clampInterval(typical),
    intervals: gaps.length,
    regular: gaps.length >= 2 && median(gaps.map(gap => Math.abs(gap - typical))) <= typical * REGULAR_SPREAD,
  };
}

function pastError(orders: Order[], weight = 1) {
  const errors: number[] = [];
  // Replay recent completed intervals using only information available at each order.
  for (let i = Math.max(2, orders.length - 8); i < orders.length; i++) {
    const estimate = intervalFor(orders.slice(0, i), weight);
    errors.push(Math.abs(estimate.intervalDays - (orders[i][0] - orders[i - 1][0])));
  }
  return errors.length >= 2 ? Math.round(median(errors)) : null;
}

export function productRunOut(items: ItemPurchase[], lastPurchaseDate?: string, asOf?: number) {
  const byProduct = new Map<string, Map<number, number>>();
  const labels = new Map<string, { date: string; name: string }>();
  const weights = new Map<string, number>();
  for (const item of inferPackLines(identifyProducts(items))) {
    const family = productFamily(item.key);
    const key = family?.key ?? item.key;
    const units = key === "family:04" ? needlePackSize(item.product) : 1;
    // Any unknown pack in this series means we can only compare dates.
    if (!units) weights.set(key, 0);
    const days = byProduct.get(key) ?? new Map<number, number>();
    const day = dayIndex(item.date);
    days.set(day, (days.get(day) ?? 0) + item.quantity * (units ?? 1));
    byProduct.set(key, days);
    const latest = labels.get(key);
    if (!latest || latest.date <= item.date) {
      const name = family ? family.label : !item.legacyKey && item.articleCode ? `${item.product} (${item.articleCode})` : item.product;
      labels.set(key, { date: item.date, name });
    }
  }

  const lastPurchase = items.reduce((last, item) => Math.max(last, dayIndex(item.date)),
    lastPurchaseDate ? dayIndex(lastPurchaseDate) : -Infinity);
  let best: { product: string; productKey: string; lastDay: number; intervalDays: number; purchases: number; regular: boolean; intervals: number; weight: number; orders: Order[] } | null = null;
  for (const [product, days] of byProduct) {
    const purchases = [...days.entries()].sort((a, b) => a[0] - b[0]);
    if (purchases.length < 2) continue;
    const [lastDay] = purchases[purchases.length - 1];
    if (lastPurchase - lastDay > STALE_PRODUCT_DAYS) continue;
    const weight = weights.get(product) ?? QUANTITY_WEIGHT;
    const estimate = intervalFor(purchases, weight);
    const { intervalDays } = estimate;
    const grace = Math.max(MIN_INTERVAL_DAYS, Math.round(intervalDays * RUN_OUT_GRACE));
    if (lastDay + intervalDays + grace < lastPurchase) continue;
    const candidate = { product: labels.get(product)!.name, productKey: product, lastDay, ...estimate, purchases: purchases.length, weight, orders: purchases };
    if (!best) {
      best = candidate;
      continue;
    }
    // A once-due item must not mask another product entering its reorder window.
    if (asOf !== undefined && candidate.purchases >= 3 && best.purchases >= 3) {
      const current = (v: { lastDay: number; intervalDays: number }) => {
        const left = v.lastDay + v.intervalDays - asOf;
        return left >= -7 && left <= reminderLead(v);
      };
      if (current(candidate) !== current(best)) {
        if (current(candidate)) best = candidate;
        continue;
      }
    }
    // Products bought three or more times are more reliable; among equals,
    // the one that runs out first decides.
    const reliable = candidate.purchases >= 3;
    const bestReliable = best.purchases >= 3;
    if (reliable !== bestReliable ? reliable : candidate.lastDay + candidate.intervalDays < best.lastDay + best.intervalDays) {
      best = candidate;
    }
  }
  return best;
}

type NeedInput = {
  invoiceDates: string[];
  items: ItemPurchase[];
  now: Date;
  unit?: ReorderUnit | null;
};

// Conditional on having reached this many days since the last purchase.
// Same-day invoices count once. The unfinished interval is never a label.
export function nextWeekEvidence(invoiceDates: string[], asOf: string) {
  const dates = [...new Set(invoiceDates.filter(d => d <= asOf).map(dayIndex))]
    .sort((a,b) => a-b).slice(-13);
  const elapsed = dayIndex(asOf) - dates[dates.length - 1];
  let hits = 0, comparable = 0;
  for (let i=1; i<dates.length; i++) {
    const gap = dates[i] - dates[i-1];
    if (gap <= elapsed) continue;
    comparable++;
    if (gap <= elapsed + 7) hits++;
  }
  return { hits, comparable };
}

export function predictNeed(input: NeedInput): NeedPrediction | null {
  const prediction = forecastNeed(input);
  if (!prediction) return null;
  const asOf = tehranDateKey(input.now);
  const since = dayIndex(asOf) - RECENT_PURCHASE_DAYS;
  const recent = new Set(input.invoiceDates.filter(date => date <= asOf).map(dayIndex).filter(day => day > since));
  const activeSince = dayIndex(asOf) - 90;
  const activeDays = [...recent].filter(d => d > activeSince).length;
  return { ...prediction,
    ...(!input.unit && isDue(prediction) ? { nextWeekEvidence: nextWeekEvidence(input.invoiceDates,asOf) } : {}),
    recentPurchases: recent.size, activeDays, configuredUnit: !!input.unit };
}

function forecastNeed(input: NeedInput): NeedPrediction | null {
  const asOf = tehranDateKey(input.now);
  const invoiceDates = input.invoiceDates.filter(date => date <= asOf);
  const items = input.items.filter(item => item.date <= asOf);
  const today = dayIndex(asOf);

  const build = (basis: NeedBasis, fromDay: number, intervalDays: number, regular: boolean, product: string | null) => {
    const daysSinceLast = today - fromDay;
    return {
      basis,
      intervalDays,
      progress: daysSinceLast / intervalDays,
      daysSinceLast,
      daysToDue: fromDay + intervalDays - today,
      regular,
      product,
    };
  };

  if (input.unit) {
    const quantities = unitOrders(identifyProducts(items), input.unit);
    const orders: Order[] = [...quantities].map(([date, qty]): Order => [dayIndex(date), qty]).sort((a, b) => a[0] - b[0]);
    const stock = stockTiming(input.unit, orders, today);
    if (stock) return stock;
    if (orders.length < 2) return null;
    const estimate = intervalFor(orders);
    return {
      ...build("product", orders[orders.length - 1][0], estimate.intervalDays, estimate.regular, input.unit.label),
      productKey: reorderUnitKey(input.unit),
      intervals: estimate.intervals,
      errorDays: pastError(orders),
      leadDays: Math.min(input.unit.leadDays ?? 7, estimate.intervalDays - 1),
    };
  }
  if (!invoiceDates.length) return null;
  const lastDate = invoiceDates.reduce((latest, date) => date > latest ? date : latest);
  const lastDay = dayIndex(lastDate);
  const cycle = purchaseCycle(invoiceDates);
  const runOut = items.length ? productRunOut(items, lastDate, today) : null;
  // Mixed baskets can alternate. Use a customer-level reminder only if a
  // distinct, frequent cycle is due and the selected SKU is already stale.
  if (runOut && cycle && cycle.purchases >= 5 && cycle.medianDays <= 45 &&
      runOut.lastDay + runOut.intervalDays < today - 7 &&
      cycle.medianDays + lastDay >= today - 7 &&
      cycle.medianDays + lastDay <= today + reminderLead({intervalDays:cycle.medianDays})) {
    return { ...build("cycle", lastDay, cycle.medianDays, cycle.regular, null), intervals: cycle.purchases - 1 };
  }
  // A product bought three or more times is the most specific signal; one
  // bought twice still beats a cycle built from a single gap.
  if (runOut && (runOut.purchases >= 3 || !cycle || cycle.purchases < 3)) {
    return {
      ...build("product", runOut.lastDay, runOut.intervalDays, runOut.regular, runOut.product),
      productKey: runOut.productKey,
      intervals: runOut.intervals,
      errorDays: pastError(runOut.orders, runOut.weight),
    };
  }
  if (cycle) return { ...build("cycle", lastDay, cycle.medianDays, cycle.regular, null), intervals: cycle.purchases - 1 };
  return build("single", lastDay, SINGLE_PURCHASE_DAYS, false, null);
}

/** How many days before the predicted need the reminder starts. */
export function reminderLead(prediction: Pick<NeedPrediction, "leadDays" | "intervalDays">) {
  return prediction.leadDays ?? Math.min(ESTIMATE_LEAD_DAYS, Math.ceil(prediction.intervalDays / 3));
}

/** About to run out: inside the reminder window and at most a week past the date. */
export function isDue(prediction: NeedPrediction) {
  if (prediction.daysToDue > reminderLead(prediction)) return false;
  return prediction.basis === "stock" || (prediction.daysToDue >= -7 && (prediction.intervals ?? 0) >= 2);
}

export type Likelihood = "high" | "medium" | "low";

/**
 * Relative priority, never an individual purchase probability.
 */
export function purchaseLikelihood(prediction: NeedPrediction): Likelihood | null {
  if (!isDue(prediction)) return null;
  // A counted stock is a measurement, not a guess from the calendar.
  if (prediction.basis === "stock") return prediction.daysToDue < -7 ? "medium" : "high";
  const recent = prediction.recentPurchases ?? 0;
  if (prediction.activeDays != null) {
    // Limit strong predictions to customers still ordering frequently.
    const active = prediction.activeDays;
    if (prediction.basis === "product" && prediction.intervalDays <= 45 &&
        recent >= 5 && active >= 2 && prediction.errorDays != null &&
        prediction.errorDays <= 10) return "high";
    if (recent >= 3 && active >= 1 && prediction.intervalDays <= 70) return "medium";
    return "low";
  }
  if (prediction.intervalDays <= 45 && recent >= 5) return "high";
  return prediction.intervalDays <= 70 && recent >= 3 ? "medium" : "low";
}

/**
 * Score and wording for the timing part of a target. The best moment is just
 * before the predicted need, not after the customer has bought elsewhere; a
 * long silence is a win-back case instead.
 */
export function timingSignal(prediction: NeedPrediction) {
  const { progress, basis, regular } = prediction;
  if (prediction.daysToDue > reminderLead(prediction)) return null;
  if (basis === "stock") return { kind: "reorder" as const, points: 35 };
  const confidence = basis === "single" ? 0.6 : regular ? 1 : 0.75;
  if (progress >= 2 && basis !== "single") return { kind: "winback" as const, points: Math.round(30 * confidence) };
  const points = progress < 1 ? 35 : progress < 1.5 ? 30 : 22;
  const kind = basis === "single" ? "first_purchase" : "reorder";
  return { kind, points: Math.round(points * confidence) } as const;
}

const persianNumber = new Intl.NumberFormat("fa-IR");

/** One plain sentence explaining the timing. */
export function timingReason(prediction: NeedPrediction) {
  const { basis, daysToDue, daysSinceLast, intervalDays, regular, product } = prediction;
  const when =
    daysToDue > 0
      ? `حدود ${persianNumber.format(daysToDue)} روز دیگر`
      : daysToDue === 0
        ? "همین روزها"
        : `حدود ${persianNumber.format(-daysToDue)} روز پیش`;
  if (basis === "stock") {
    return `موعد تقریبی سفارش ${product} ${when}، بر اساس موجودی گزارش‌شده و آستانهٔ سفارش ${persianNumber.format(prediction.reorderAt!)}`;
  }
  if (basis === "product") {
    const recipe = prediction.productKey === INFERRED_PACK ? "، الگوی احتمالی ۲ جفت پد، ۱ ملحفه و ۱ کیف در یک فاکتور" : "";
    const error = prediction.errorDays == null ? "" : `؛ میانهٔ خطای پیش‌بینی‌های قبلی ${persianNumber.format(prediction.errorDays)} روز`;
    const evidence = prediction.intervals ? ` (بر اساس ${persianNumber.format(prediction.intervals)} فاصلهٔ خرید)` : "";
    return `موعد تقریبی سفارش ${product} ${when}${recipe}${evidence}${error}`;
  }
  if (basis === "cycle") {
    return `${persianNumber.format(daysSinceLast)} روز از آخرین خرید گذشته؛ معمولاً هر ${persianNumber.format(
      intervalDays,
    )} روز خرید می‌کند${regular ? " (منظم)" : ""}`;
  }
  return `${persianNumber.format(daysSinceLast)} روز از اولین روز خرید گذشته است. برای تخمین موعد سفارش بعدی هنوز سابقهٔ تکرار خرید کافی نیست.`;
}

/** Order comparable opportunities by repeat evidence, then business value. */
export function reorderPriority(x: NeedPrediction) {
  if (!isDue(x)) return 0;
  if (x.basis === "stock") return 100;
  const frequency = 2 * Math.min(x.recentPurchases ?? 0, 10) + 2 * Math.min(x.activeDays ?? 0, 6);
  const close = Math.max(0, 9 - Math.abs(x.daysToDue - 3));
  const evidence = Math.min(10, x.intervals ?? 0);
  // Favor repeated, short, accurate series over a high overall order count.
  const history = x.basis === "product" ? 14 / (1 + (x.errorDays ?? 28) / 7) : 0;
  const pace = 18 / (1 + x.intervalDays / 14);
  return Math.round(frequency + close + evidence + history + pace + (x.configuredUnit ? 5 : 0));
}
