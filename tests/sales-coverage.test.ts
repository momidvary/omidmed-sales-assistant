import assert from "node:assert/strict";
import test from "node:test";
import { evaluateSalesCoverage, type CoverageInput, type CoverageSnapshot } from "../src/lib/sales-coverage";
import { reorderUnitKey, type ReorderUnit } from "../src/lib/sales/reorder-unit";

function base(): CoverageInput {
  return { start: "2026-03-01", end: "2026-03-07", invoices: [], items: [], snapshots: [], touches: [] };
}
function sale(data: CoverageInput, customer: string, day: string, codes = ["pad"], amount = 100) {
  const id = String(data.invoices.length);
  data.invoices.push({ id, customer_id: customer, invoice_date: day, total_amount: amount });
  for (const code of codes) data.items.push({ invoice_id: id, quantity: 1, product_name: code, holo_article_code: code });
}
function snapshot(day: string, key?: string): CoverageSnapshot {
  return { day, at: day + "T10:00:00Z", items: [{customerId: "A", product: key ? {key, label: key} : null}] };
}

test("same-day duplicates, first-time and service lines do not inflate repeat coverage", () => {
  const d = base();
  sale(d, "A", "2026-02-01", ["pad", "needle", "حمل"]);
  sale(d, "A", "2026-03-01", ["pad", "needle", "strap", "حمل"]);
  sale(d, "A", "2026-03-01");
  sale(d, "A", "2026-03-02"); // no whole day for a follow-up between these orders
  d.snapshots = [snapshot("2026-02-27"), snapshot("2026-02-28", "sku:pad")];
  d.touches = [{ customerId: "A", channel: "followup", at: "2026-02-27T09:00:00Z", outcome: "stock_remaining" },
    { customerId: "A", channel: "sms", at: "2026-02-28T15:00:00Z" },
    { customerId: "A", channel: "sms", at: "2026-02-28T21:00:00Z" }]; // already Mar 1 in Tehran
  const r = evaluateSalesCoverage(d);
  assert.equal(r.events.length, 3);
  assert.equal(r.repeatCustomers, 1);
  assert.equal(r.evaluable, 2);
  assert.equal(r.covered, 2);
  assert.equal(r.contacted, 2);
  const needle = r.events.find(e => e.key === "sku:needle")!;
  assert.equal(needle.observedProductDay, null);
  assert.equal(needle.touchDay, "2026-02-27");
  assert.equal(needle.touchAfterViewDay, "2026-02-28");
  assert.equal(needle.earlyFeedbackDay, "2026-02-27");
  assert.equal(r.events.find(e => e.day === d.start && e.key === "sku:pad")?.observedProductDay, "2026-02-28");
  const next = r.events.find(e => e.day === "2026-03-02")!;
  assert.equal(next.observed, "unknown");
  assert.equal(next.evaluable, false);
  assert.equal(next.touchDay, null);
});

test("absence requires captures on each eligible day; incomplete, empty, and missing touch evidence differ", () => {
  const d = base();
  sale(d, "A", "2026-02-26");
  sale(d, "A", "2026-03-01");
  d.touches = null;
  d.snapshots = [{ day: "2026-02-28", items: [] }];
  assert.equal(evaluateSalesCoverage(d).unknown, 1);
  d.snapshots.push({day: "2026-02-27", items: []});
  const r = evaluateSalesCoverage(d);
  assert.equal(r.missed, 1);
  assert.equal(r.contacted, null);
  assert.equal(r.windowDays, 13);
  assert.equal(r.snapshotDays, 2);
  d.touches = [{customerId: "A", channel: "sms", at: "2026-02-28T21:00:00Z"}];
  assert.equal(evaluateSalesCoverage(d).contacted, 0, "invoice day in Tehran is excluded");
});

test("a complete kit on one invoice defines a repeat; components and alternative pads are handled", () => {
  const d = base();
  const unit: ReorderUnit = { label: "پک", parts: [{keys: ["sku:f", "sku:s"], quantity: 2}, {keys: ["sku:bag"], quantity: 1}] };
  d.customers = [{ id: "A", name: "clinic", reorder_unit: unit }];
  sale(d, "A", "2026-02-01", ["f", "f", "bag"]);
  sale(d, "A", "2026-03-01", ["s", "s"]);
  sale(d, "A", "2026-03-01", ["bag"]);
  sale(d, "A", "2026-03-07", ["s", "s", "bag"]);
  const key = reorderUnitKey(unit);
  const permuted: ReorderUnit = { ...unit, label: "new", parts: [unit.parts[1], {quantity: 2, keys: ["sku:s", "sku:f"]}] };
  assert.equal(reorderUnitKey(permuted), key);
  d.snapshots.push(snapshot("2026-03-06", key));
  const r = evaluateSalesCoverage(d);
  assert.deepEqual(r.events.map(e => [e.previousDay, e.day, e.key, e.observedProductDay, e.replayProductDay]), [["2026-02-01", "2026-03-07", key, "2026-03-06", null]]);
});

test("historical ranks cap 20 and use neither outcome invoice nor a future customer's purchases", () => {
  const d = base();
  for (let i = 0; i < 21; i++) {
    const id = String(i).padStart(2, "0");
    for (const day of ["2026-01-30", "2026-02-09", "2026-02-19", "2026-03-01"]) {
      sale(d, id, day, ["pad"], day === "2026-03-01" && i === 20 ? 1e9 : 100);
    }
  }
  sale(d, "future", "2026-03-07", ["pad"], 1e9);
  const r = evaluateSalesCoverage(d);
  assert.equal(r.evaluable, 21);
  assert.equal(r.replayed, 20);
  assert.equal(r.events.find(e => e.customerId === "20")?.replayDay, null);
  assert.equal(r.events.find(e => e.customerId === "00")?.replayProductDay, "2026-02-25");
  assert.equal(r.unknown, 21);
});

test("backfilled invoice headers and their line items cannot become past evidence before import", () => {
  const d = base();
  for (const date of ["2026-01-30", "2026-02-09", "2026-02-19", "2026-03-01"]) sale(d, "A", date);
  assert.equal(evaluateSalesCoverage(d).replayed, 1);
  for (const invoice of d.invoices) invoice.created_at = "2026-02-28T04:30:01Z"; // 08:00:01 Tehran, after replay
  const r = evaluateSalesCoverage(d);
  assert.equal(r.events.length, 1, "truth is still evaluated by sale date");
  assert.equal(r.replayed, 0);
  for (const invoice of d.invoices) invoice.created_at = "2026-02-28T04:30:00Z";
  assert.equal(evaluateSalesCoverage(d).replayed, 1);
});

test("another colour of the same product group is a repeat, and older lists that named one SKU still count", () => {
  const d = base();
  sale(d, "A", "2026-02-01", ["0202001"]);
  sale(d, "A", "2026-03-01", ["0202013"]);
  d.snapshots = [snapshot("2026-02-27", "sku:0202001"), snapshot("2026-02-28", "family:02")];
  const r = evaluateSalesCoverage(d);
  assert.deepEqual(r.events.map(e => [e.key, e.product, e.observedProductDay]), [["family:02", "ملحفه", "2026-02-27"]]);
});
