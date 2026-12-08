import assert from "node:assert/strict";
import test from "node:test";
import { displayedList, type ListViewTarget } from "../src/lib/sms/list-view";

const ranked: ListViewTarget[] = Array.from({ length: 22 }, (_, rank) => ({
  customerId: String(rank + 1),
  kind: "reorder",
  score: 80 - rank,
  product: { key: "sku:16", label: "پد" },
}));

test("records an available empty list and excludes cards not shown after an SMS", () => {
  assert.deepEqual(displayedList([], []), []);
  const visible = ranked.slice(1).map(target => target.customerId);
  const displayed = displayedList(ranked, visible);
  assert.ok(displayed);
  assert.deepEqual(displayed[0], { ...ranked[1], position: 1 });
  assert.deepEqual(displayed[19], { ...ranked[20], position: 20 });
  assert.deepEqual(displayed[20], { ...ranked[21], position: 21 });
});

test("unknown and repeated ids cannot fabricate rows or change server ranking", () => {
  assert.equal(displayedList(ranked, ["missing"]), null);
  assert.equal(displayedList(ranked, ["1", "1"]), null);
  assert.deepEqual(displayedList(ranked, ["2", "1"])?.map(item => item.customerId), ["1", "2"]);
});
