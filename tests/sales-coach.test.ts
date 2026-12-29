import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";

type Row = {
  id: string;
  question: string;
  reply: string;
  answered: number;
  key: string;
  evidence?: number;
  result?: string;
};
type Sale = { at: number | null; products: string[] };
const advisor = runInNewContext(
  readFileSync("tools/omidmed-local/advisor.js", "utf8") + ";salesAdvisor",
) as {
  draft(
    q: string,
    rows: Row[],
    sales?: Sale[],
  ): { text: string; reason: string };
  reconcile(rows: Row[], key: string, sales: Sale[], now: number): Row[];
  summary(sales: unknown[]): Sale[];
};
const q = "پد دارید؟";
const row = {
  id: "1",
  key: "k",
  question: q,
  reply: "چند جفت نیاز دارید؟ نام شخص 09121111111",
  answered: 100,
};
test("local tactic adapts to answers without repeating names, phone or prices", () => {
  assert.match(advisor.draft(q, []).text, /ابعاد/);
  const draft = advisor.draft(q, [row]);
  assert.match(draft.text, /تعدادی/);
  assert.doesNotMatch(draft.text, /شخص|0912/);
  assert.match(advisor.draft(q, [{ ...row, result: "lost" }]).text, /ابعاد/);
  assert.match(advisor.draft("یک عدد پروب اشکی میخوام", []).text, /سوکت/);
  assert.match(advisor.draft("کیفیت پد چطوره", []).text, /دوخت/);
  assert.match(advisor.draft("هزینه ارسال", []).text, /بیشتر از ۲۰ میلیون/);
  assert.equal(advisor.draft("دیگر پیام ندید", []).text, "");
});
test("use only matching product families for purchase prompts", () => {
  const past = [{ at: 50, products: ["پد"] }];
  assert.match(advisor.draft("مثل دفعه قبل", [], past).text, /پد/);
  assert.doesNotMatch(advisor.draft("نیدل دارید", [], past).text, /پد/);
  const sale = advisor.summary([
    {
      date: "2026-10-10",
      createdAt: "2026-10-11T12:00:00Z",
      products: [{ name: "پد چینی یک رو چرم" }, { name: "پروب رکتال" }],
    },
  ])[0];
  assert.equal(sale.products.join(","), "پد");
  assert.equal(sale.at, null);
});
test("one credit for the closest earlier answer to the same buyer and product over seven days", () => {
  const rows = [
    row,
    { ...row, id: "2", answered: 200 },
    { ...row, id: "3", key: "other", answered: 300 },
  ];
  const sale = { at: 400, products: ["پد"] };
  const match = advisor.reconcile(rows, "k", [sale], 500);
  assert.equal(match.filter((x) => x.evidence).length, 1);
  assert.equal(match[1].evidence, 400);
  for (const other of [
    { ...sale, at: 100 },
    { ...sale, at: 200 + 7 * 86400000 + 1 },
    { ...sale, products: ["پک"] },
  ]) {
    assert.equal(
      advisor.reconcile(rows, "k", [other], 1e9).some((x) => x.evidence),
      false,
    );
  }
  assert.equal(
    advisor.reconcile(rows, "k", [sale], 310).some((x) => x.evidence),
    false,
  );
  const alternate = { ...row, reply: "چه مدل پدی؟" };
  assert.match(
    advisor.draft(q, [alternate, alternate, match[1]]).text,
    /تعدادی/,
  );
});

test("someone asking for time should not receive another sales pitch", () => {
  const suggested = advisor.draft("سلام اجازه بدین پیدا کنم", [row]);
  assert.match(suggested.text, /هر وقت/);
  assert.doesNotMatch(suggested.text, /سفارش|قیمت|پد/);
});

test("bank details are not material for a sales prompt", () => {
  for (const text of [
    "بانک مقصد نمونه",
    "صاحب سپرده نمونه",
    "مبلغ انتقال آزمایشی",
    "شبای مقصد",
    "IR00 0000 0000 0000 0000 0000 00",
    "۰۰۰۰-۰۰۰۰-۰۰۰۰-۰۰۰۰",
  ])
    assert.equal(advisor.draft("قیمت پد " + text, []).text, "");
});
