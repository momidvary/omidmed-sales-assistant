import assert from "node:assert/strict";
import test from "node:test";

import { coreName, currentCustomerMatcher, mobilesIn } from "../src/lib/prospects/match";

test("finds every mobile written on a customer file", () => {
  assert.deepEqual(mobilesIn("09171234567 | ۰۹۳۶ ۱۱۱ ۲۲۳۳"), ["09171234567", "09361112233"]);
  assert.deepEqual(mobilesIn("+98 912 000 0001"), ["09120000001"]);
  assert.deepEqual(mobilesIn("071-32345678"), []);
});

test("clinic names compare without titles, generic words or Arabic letters", () => {
  assert.equal(coreName("کلینیک فیزیوتراپی خادم‌الحسینی"), coreName("خادم الحسيني"));
  assert.equal(coreName("مرکز فیزیوتراپی"), "");
});

test("a current customer is matched by any of its mobiles or by name in the same province", () => {
  const isCustomer = currentCustomerMatcher([
    { name: "فيزيوتراپي نصيري", phone: "09131112233 | 09380000000", province_resolved: "اصفهان" },
  ]);
  assert.equal(isCustomer({ name: "x", mobiles: ["09380000000"], province: "تهران" }), true);
  assert.equal(isCustomer({ name: "کلینیک نصیری", mobiles: ["09121234567"], province: "اصفهان" }), true);
  assert.equal(isCustomer({ name: "کلینیک نصیری", mobiles: ["09121234567"], province: "تهران" }), false);
});
