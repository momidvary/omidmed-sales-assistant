import { isServiceLine } from "@/lib/products/service-lines";
import { normalizeSearchText } from "@/lib/search/normalize";

export type ItemPurchase = {
  date: string;
  product: string;
  quantity: number;
  articleCode?: string | null;
  invoiceId?: string;
};

export type ReorderUnit = {
  label: string;
  leadDays?: number;
  reorderAt?: number;
  stockCounts?: { date: string; quantity: number }[];
  parts: { quantity: number; keys: string[] }[];
};

/** Comparable across labels, part ordering and stock-count updates. */
export function reorderUnitKey(unit: ReorderUnit) {
  const parts = unit.parts.map(part => JSON.stringify([part.quantity, [...part.keys].sort()]));
  return "kit:" + JSON.stringify(parts.sort());
}

function isQuantity(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function isStockDate(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value + "T00:00:00Z");
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

export function isReorderUnit(value: unknown): value is ReorderUnit {
  if (!value || typeof value !== "object") return false;
  const unit = value as ReorderUnit;
  if (typeof unit.label !== "string" || !unit.label.trim() || unit.label.length > 120 ||
      !Array.isArray(unit.parts) || !unit.parts.length || unit.parts.length > 30) return false;
  if (unit.leadDays !== undefined && (!Number.isInteger(unit.leadDays) || unit.leadDays < 0 || unit.leadDays > 365)) return false;
  if (unit.reorderAt !== undefined && !isQuantity(unit.reorderAt)) return false;
  if (unit.stockCounts !== undefined) {
    if (!Array.isArray(unit.stockCounts)) return false;
    const dates = new Set<string>();
    for (const count of unit.stockCounts) {
      if (!count || !isQuantity(count.quantity) || !isStockDate(count.date) || dates.has(count.date)) return false;
      dates.add(count.date);
    }
  }
  const seen = new Set<string>();
  for (const part of unit.parts) {
    if (!part || !Number.isFinite(part.quantity) || part.quantity <= 0 ||
        !Array.isArray(part.keys) || !part.keys.length || part.keys.length > 100) return false;
    for (const key of part.keys) {
      if (typeof key !== "string" || !/^(sku|name):.+$/u.test(key) || key.length > 512 || seen.has(key)) return false;
      seen.add(key);
    }
  }
  return true;
}

export function identifyProducts(items: ItemPurchase[]) {
  // Resolve older, uncoded lines only when the same name identifies one SKU.
  const codes = new Map<string, Set<string>>();
  const goods = items.filter(item => item.quantity > 0 && item.product.trim() && !isServiceLine(item.product));
  for (const item of goods) {
    const name = normalizeSearchText(item.product);
    const code = item.articleCode?.trim();
    if (!code) continue;
    const known = codes.get(name) ?? new Set<string>();
    known.add(code);
    codes.set(name, known);
  }
  return goods.map(item => {
    const nameKey = "name:" + normalizeSearchText(item.product);
    const known = codes.get(nameKey.slice(5));
    const code = item.articleCode?.trim() || (known?.size === 1 ? [...known][0] : null);
    return { ...item, key: code ? "sku:" + code : nameKey, legacyKey: (known?.size ?? 0) <= 1 ? nameKey : null };
  });
}

// Holoo article codes start with the product group. Colours, sizes and brands in
// one group replace each other for a clinic, so "when do they run out" is asked of
// the group. Needle packs hold 100, 500 or 1000 pieces, so raw box counts are not compared.
const FAMILIES: Record<string, { label: string; comparable: boolean }> = {
  "01": { label: "پد", comparable: true },
  "02": { label: "ملحفه", comparable: true },
  "03": { label: "کیف", comparable: true },
  "04": { label: "نیدل", comparable: false },
  "05": { label: "ژل", comparable: true },
  "06": { label: "استرپ", comparable: true },

};

/** The product group a SKU key belongs to; null when it stands on its own. */
export function productFamily(key: string) {
  const code = /^sku:(\d{2})\d{5}$/.exec(key)?.[1];
  // In Holoo 12 also includes cables and probes. A replacement cable
  // cannot refill a supply of disposable adhesive electrodes.
  if (key === "sku:1201008") return { key, label: "الکترود چسبی", comparable: true };
  const family = code ? FAMILIES[code] : undefined;
  return family ? { key: "family:" + code, ...family } : null;
}

/** Count units supplied by complete orders. A separate component order does not restart a pack cycle. */
export function unitOrders(items: ReturnType<typeof identifyProducts>, unit: ReorderUnit) {
  const parts = new Map(unit.parts.flatMap((part, index) => part.keys.map(key => [key, index] as const)));
  const invoices = new Map<string, { date: string; counts: number[] }>();
  for (const item of items) {
    const index = parts.get(item.key) ?? (item.legacyKey ? parts.get(item.legacyKey) : undefined);
    if (index === undefined) continue;
    const id = item.invoiceId ?? item.date;
    const order = invoices.get(id) ?? { date: item.date, counts: unit.parts.map(() => 0) };
    order.counts[index] += item.quantity;
    invoices.set(id, order);
  }
  const days = new Map<string, number>();
  for (const { date, counts } of invoices.values()) {
    const quantity = Math.floor(Math.min(...counts.map((count, i) => count / unit.parts[i].quantity)));
    if (quantity > 0) days.set(date, (days.get(date) ?? 0) + quantity);
  }
  return days;
}

/** Only explicit pack counts. A size such as 35*100 is not a pack size. */
export function needlePackSize(name: string): number | null {
  const clean = normalizeSearchText(name).replace(/\u200c/g, " ").replace(/(\d+)\s*[*×x]\s*\d+/g, " ");
  const sizes = new Set<number>();
  for (const match of clean.matchAll(/(?:^|[^آ-ی0-9])(1000|500|100|هزار|پانصد|صد)\s*(?:عددی|تایی)/gu)) {
    sizes.add(({هزار:1000,پانصد:500,صد:100} as Record<string,number>)[match[1]] ?? Number(match[1]));
  }
  return sizes.size === 1 ? [...sizes][0] : null;
}

export const INFERRED_PACK = "pack:2pads-sheet-bag";

/** Infer a pack only from repeated exact ratios within individual invoices.
 * A loose pad/sheet invoice breaks the sequence, a bag-only invoice does not.
 * Explicit customer recipes always bypass this inference.
 */
export function inferPackLines(goods: ReturnType<typeof identifyProducts>) {
  const invoices = new Map<string, { date: string; pad: number; sheet: number; bag: number }>();
  for (const item of goods) {
    if (!item.invoiceId) continue;
    const family = productFamily(item.key)?.key;
    if (family !== "family:01" && family !== "family:02" && family !== "family:03") continue;
    const row = invoices.get(item.invoiceId) ?? { date:item.date, pad:0, sheet:0, bag:0 };
    if (family === "family:01") row.pad += item.quantity;
    if (family === "family:02") row.sheet += item.quantity;
    if (family === "family:03") row.bag += item.quantity;
    invoices.set(item.invoiceId, row);
  }
  const exact = (r: {pad:number; sheet:number; bag:number}) =>
    r.sheet > 0 && Number.isInteger(r.sheet) && r.pad === 2*r.sheet && r.bag === r.sheet;
  let reset = "";
  for (const r of invoices.values()) {
    if ((r.pad || r.sheet) && !exact(r) && r.date > reset) reset = r.date;
  }
  const packs = [...invoices].filter(([,r]) => r.date > reset && exact(r));
  if (new Set(packs.map(([,r]) => r.date)).size < 3) return goods;
  const others = goods.filter(item => {
    const family = productFamily(item.key)?.key;
    return family !== "family:01" && family !== "family:02" && family !== "family:03";
  });
  return [...others,...packs.map(([invoiceId,r]) => ({
    invoiceId, date:r.date, product:"پک پد، ملحفه و کیف", key:INFERRED_PACK, legacyKey:null,
    articleCode:null, quantity:r.sheet,
  }))];
}
