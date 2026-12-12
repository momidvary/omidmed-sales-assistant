import assert from "node:assert/strict";
import test from "node:test";

import { allTargets, isSafeSourceUrl, pageShowsMobile, parseFound, pickTargets, targetKey } from "../src/lib/prospects/collect";

test("only public https pages are opened to check a number", () => {
  assert.equal(isSafeSourceUrl("https://bartarinpezeshk.com/clinic/12"), true);
  for (const url of ["http://example.com", "https://127.0.0.1/x", "https://localhost/x", "https://[::1]/x",
    "https://user:pw@example.com", "https://example.com:8443/x", "https://www.instagram.com/physio", "file:///etc/passwd"]) {
    assert.equal(isSafeSourceUrl(url), false, url);
  }
});

test("a mobile counts as shown in Persian digits, spaced or with the country code", () => {
  assert.equal(pageShowsMobile("تلفن همراه: ۰۹۱۷ ۱۲۳ ۴۵ ۶۷", "09171234567"), true);
  assert.equal(pageShowsMobile("call +98-917-123-4567", "09171234567"), true);
  assert.equal(pageShowsMobile("تلفن: 071-32345678", "09171234567"), false);
});

test("search results keep valid, sourced mobiles once each", () => {
  const found = parseFound(JSON.stringify({ prospects: [
    { name: "کلینیک آرام", mobile: "۰۹۱۷۱۲۳۴۵۶۷", city: "", sourceUrl: "https://aram.ir/contact" },
    { name: "تکراری", mobile: "09171234567", city: "شیراز", sourceUrl: "https://other.ir" },
    { name: "تلفن ثابت", mobile: "07132345678", city: "شیراز", sourceUrl: "https://x.ir" },
    { name: "اینستاگرام", mobile: "09121112233", city: "تهران", sourceUrl: "https://instagram.com/a" },
  ] }), "شیراز");
  assert.deepEqual(found, [{ name: "کلینیک آرام", mobile: "09171234567", city: "شیراز", sourceUrl: "https://aram.ir/contact" }]);
  assert.deepEqual(parseFound("not json", "شیراز"), []);
});

test("unsearched places in provinces with more customers come first, then the oldest searches", () => {
  const customers = new Map([["فارس", 280], ["تهران", 150]]);
  const first = pickTargets(new Map(), customers, 2);
  assert.deepEqual(first.map(target => [target.city, target.focus]), [["شیراز", "clinics"], ["شیراز", "therapists"]]);
  const all = new Map(allTargets().map(target => [targetKey(target), "2026-12-01T00:00:00Z"]));
  all.set(targetKey({ city: "یزد", focus: "clinics" }), "2026-11-01T00:00:00Z");
  assert.equal(pickTargets(all, customers, 1)[0].city, "یزد");
  assert.ok(allTargets().length > 300);
});
