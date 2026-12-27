import assert from "node:assert/strict";
import test from "node:test";
import { lookupMobile, recentPurchases } from "../src/lib/sales/holoo";
test("lookup requires a single whole Iranian mobile, never free chat text", () => {
  for (const phone of ["۰۹۱۲۱۲۳۴۵۶۷", "+98 912-123-4567", "٠٠٩٨٩١٢١٢٣٤٥٦٧"])
    assert.equal(lookupMobile(phone), "09121234567");
  for (const bad of [
    "سلام 09121234567",
    "09121234567 09351234567",
    "02100000000",
    "34567",
    "",
    null,
    {},
  ])
    assert.equal(lookupMobile(bad), null);
});
test("popup limits the returned data to invoice dates and non-private positive goods lines", () => {
  const line = {
    invoice_id: "a",
    product_name: "پد فرانسوي",
    quantity: 25,
    line_total: 234567,
  };
  const purchases = recentPurchases(
    [{ id: "a", invoice_date: "2026-01-03" }],
    [
      line,
      { ...line, invoice_id: "other" },
      { ...line, quantity: 0 },
      { ...line, line_total: 0 },
      { ...line, product_name: "هزینه حمل" },
      { ...line, product_name: "الکترود رکتال" },
    ],
  );
  assert.deepEqual(purchases, [
    { date: "2026-01-03", products: [{ name: "پد فرانسوی", quantity: 25 }] },
  ]);
});
