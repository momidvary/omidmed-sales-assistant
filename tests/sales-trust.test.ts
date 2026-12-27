import test from "node:test";
import assert from "node:assert/strict";
import {
  catalog,
  eligibleProduct,
  introduction,
  knownCity,
  safeName,
} from "../src/lib/sales/trust";
import { freight, qualityQuestion } from "../tools/omidmed-local/guidance";

const pad = {
  article_code: "0101001",
  product_name: "پد فرانسوي يک رو چرم 6*8",
};
test("strict free freight threshold in tomans with local digit sets", () => {
  assert.equal(freight("۲۰٬۰۰۰٬۰۰۰")?.free, false);
  assert.equal(freight("20,000,000")?.remaining, 1);
  assert.equal(freight("١٩٩٩٩٩٩٩")?.remaining, 2);
  assert.equal(freight("۲۰۰۰۰۰۰۱")?.free, true);
  assert.equal(freight("۲۰ ۰۰۰ ۰۰۱")?.remaining, 0);
  for (const bad of [
    "",
    "20 میلیون",
    "-۲۰۰۰۰۰۰۱",
    "20.000.001",
    "۲۰۰۰۰۰۰۰.۱",
    "1,0",
    "0",
    "2e8",
    "9999999999999999999",
  ])
    assert.equal(freight(bad), null);
});
test("no charge, private item, unknown SKU or reused code in choices", () => {
  for (const product_name of [
    "هزینه حمل پد",
    "پد واژينال",
    "الکترود رکتال",
    "ویزیت",
  ])
    assert.equal(eligibleProduct({ ...pad, product_name }), false);
  assert.equal(eligibleProduct({ ...pad, article_code: "" }), false);
  assert.deepEqual(catalog([pad, pad]), [pad]);
  assert.deepEqual(
    catalog([pad, { ...pad, product_name: "پد دیگر" }, pad]),
    [],
  );
});
test("only an approved label, never a phone number, testimonial or unspecified town", () => {
  for (const name of ["", "۰۹۱۲۱۲۳۴۵۶۷", "ندا@example.com", "نام\nمخاطب", "  "])
    assert.equal(safeName(name), false);
  assert.equal(knownCity("كيش"), "کیش");
  assert.equal(introduction(null, "تهران", pad), "");
  assert.equal(introduction("کلینیک نمونه", "نامشخص", pad), "");
  const text = introduction("کلینیک نمونه", "تهران", pad);
  assert.match(text, /کلینیک نمونه.*تهران.*پد فرانسوی/);
  assert.doesNotMatch(text, /راضی|تضمین|توصیه|بهترین/);
});
test("different objections prompt product-specific questions", () => {
  assert.match(qualityQuestion(pad.product_name), /دوخت/);
  assert.match(qualityQuestion("ملحفه ۴۰ گرم"), /گرماژ/);
  assert.match(qualityQuestion("پد الکترود چسبی"), /چسبندگی/);
});
