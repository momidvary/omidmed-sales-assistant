import assert from "node:assert/strict";
import test from "node:test";

import { parseProspectPaste } from "../src/lib/sales/prospect-import";

test("reads Excel rows, skips the header and keeps a repeated mobile once", () => {
  const parsed = parseProspectPaste([
    "نام\tموبایل\tشهر\tمنبع",
    "کلینیک آرام\t۰۹۱۷ ۱۲۳ ۴۵۶۷\tشیراز\thttps://instagram.com/aram",
    "",
    "دکتر رضایی\t+989121234567\tتهران\tنظام پزشکی",
    "کلینیک تکراری\t09171234567\tشیراز\t",
    "بدون شماره\t021-1234\tتهران\t",
  ].join("\n"));
  assert.deepEqual(parsed.rows, [
    { name: "کلینیک آرام", mobile: "09171234567", city: "شیراز", source: "https://instagram.com/aram" },
    { name: "دکتر رضایی", mobile: "09121234567", city: "تهران", source: "نظام پزشکی" },
  ]);
  assert.equal(parsed.repeated, 1);
  assert.deepEqual(parsed.invalid, [6]);
});

test("accepts comma-separated lines with the mobile in any column", () => {
  const parsed = parseProspectPaste("09351112233، فیزیوتراپی مهر، اصفهان");
  assert.deepEqual(parsed.rows, [{ name: "فیزیوتراپی مهر", mobile: "09351112233", city: "اصفهان", source: null }]);
});
