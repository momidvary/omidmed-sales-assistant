import assert from "node:assert/strict";
import test from "node:test";

import { autoConfirmChoice, suggestDepositMatches, type OpenInvoice } from "../src/lib/bank/matching";
import { smsTwinKey } from "../src/lib/bank/import";
import {
  looksLikeBankSms,
  parseBankSms,
  readForwarderPayload,
  smsDescription,
  smsFingerprint,
} from "../src/lib/bank/sms";

const melal = "ملل\nپایا\n038510972000082179\n+168.000.000\nم:4.031.891.230\n1405/09/18-18:58";

test("reads the Melal deposit SMS", () => {
  const result = parseBankSms(melal);
  assert.ok(result.ok);
  assert.deepEqual(result.sms, {
    bank: "melal",
    accountNo: "038510972000082179",
    kind: "deposit",
    amountRial: 168_000_000,
    balanceRial: 4_031_891_230,
    jalaliDate: "1405/09/18",
    gregorianDate: "2026-12-09",
    time: "18:58",
    channel: "پایا",
    isFee: false,
  });
  assert.equal(smsDescription(result.sms, "حساب شرکت"), "پیامک بانک ملل · پایا · حساب شرکت");
  assert.equal(smsDescription(result.sms), "پیامک بانک ملل · پایا · حساب …2179");
});

test("reads a withdrawal with a trailing minus, Persian digits and comma separators", () => {
  const result = parseBankSms("ملل\nانتقال\n038510972000082179\n۲۵,۰۰۰,۰۰۰-\nم:۱,۲۰۰,۰۰۰\n۱۴۰۵/۰۹/۱۹-۰۹:۰۵");
  assert.ok(result.ok);
  assert.equal(result.sms.kind, "withdrawal");
  assert.equal(result.sms.amountRial, 25_000_000);
  assert.equal(result.sms.balanceRial, 1_200_000);
  assert.equal(result.sms.time, "09:05");
});

test("reads keyword-style SMS from other banks", () => {
  const result = parseBankSms("بانك ملت\nواريز: 1,000,000\nحساب: 1234567890\nمانده: 10,000,000\n05/09/20\n10:30");
  assert.ok(result.ok);
  assert.equal(result.sms.bank, "mellat");
  assert.equal(result.sms.kind, "deposit");
  assert.equal(result.sms.amountRial, 1_000_000);
  assert.equal(result.sms.balanceRial, 10_000_000);
  assert.equal(result.sms.jalaliDate, "1405/09/20");
  assert.equal(result.sms.accountNo, "1234567890");
});

test("reads the Mellat layout: account, balance without a colon, two-digit year", () => {
  const result = parseBankSms("انتقال:5,000,000-\nحساب 7798122414\nمانده284.647.032\n05/09/19-21:23");
  assert.ok(result.ok);
  assert.equal(result.sms.kind, "withdrawal");
  assert.equal(result.sms.amountRial, 5_000_000);
  assert.equal(result.sms.accountNo, "7798122414");
  assert.equal(result.sms.balanceRial, 284_647_032);
  assert.equal(result.sms.jalaliDate, "1405/09/19");
  assert.equal(result.sms.time, "21:23");

  const deposit = parseBankSms("واریز:12,000,000+\nحساب 7798122414\nمانده296.647.032\n05/09/19-22:00");
  assert.ok(deposit.ok);
  assert.equal(deposit.sms.kind, "deposit");
  assert.equal(deposit.sms.amountRial, 12_000_000);
});

test("reads Mellat SMS that say برداشت or واریز before the amount", () => {
  for (const [body, kind] of [
    ["حساب 7798122414\nبرداشت5.000.000\nمانده284.647.032\n05/09/19-21:23", "withdrawal"],
    ["حساب 7798122414\nواریز 12.000.000\nمانده284.647.032\n05/09/19-21:23", "deposit"],
    ["برداشت\n5.000.000\nحساب 7798122414\nمانده284.647.032\n05/09/19-21:23", "withdrawal"],
  ] as const) {
    const result = parseBankSms(body);
    assert.ok(result.ok, body);
    assert.equal(result.sms.kind, kind);
    assert.equal(result.sms.accountNo, "7798122414");
    assert.equal(result.sms.balanceRial, 284_647_032);
  }
});

test("a Mellat SMS without its amount line is kept for review, not guessed", () => {
  const sample = "حساب 7798122414\nمانده284.647.032\n05/09/19-21:23";
  assert.deepEqual(parseBankSms(sample), { ok: false, reason: "no_amount" });
  assert.equal(looksLikeBankSms(sample), true);
});

test("a bank fee withdrawal is marked as a fee", () => {
  const result = parseBankSms("رسالت\nکارمزد\n-12.000\nم:500.000\n1405/09/18 12:00");
  assert.ok(result.ok);
  assert.equal(result.sms.isFee, true);
});

test("personal messages are not bank SMS and are not kept", () => {
  const result = parseBankSms("سلام فردا ساعت 10:30 میام +2 نفر 1405/09/18");
  assert.equal(result.ok, false);
  assert.equal(looksLikeBankSms("سلام فردا میام"), false);
  assert.equal(looksLikeBankSms("ملل\nمانده حساب شما کم است"), true);
  assert.equal(looksLikeBankSms("ملل\nرمز پویا: 12345"), false);
});

test("the same SMS gives the same fingerprint", () => {
  const a = parseBankSms(melal);
  const b = parseBankSms(melal.replace(/\n/g, "\r\n"));
  assert.ok(a.ok && b.ok);
  assert.equal(smsFingerprint(a.sms), smsFingerprint(b.sms));
});

test("forwarder payloads are read even with raw newlines in the text", () => {
  const raw = `{"key":"k","from":"Melal","text":"${melal}","receivedStamp":1765300000000}`;
  const payload = readForwarderPayload(raw);
  assert.equal(payload?.from, "Melal");
  assert.equal(payload?.text, melal);
  assert.equal(readForwarderPayload("not json"), null);
});

test("an SMS row and a statement row for the same money share a twin key", () => {
  assert.equal(smsTwinKey("deposit", "168000000", "4031891230", "2026-12-09"), smsTwinKey("deposit", 168_000_000, 4_031_891_230, "2026-12-09"));
});

const invoices: OpenInvoice[] = [
  { id: "i1", customer_id: "c1", invoice_number: "501", invoice_date: "2026-12-08", total_amount: 16_800_000 },
  { id: "i2", customer_id: "c2", invoice_number: "502", invoice_date: "2026-12-01", total_amount: 5_000_000 },
];

function choose(open: OpenInvoice[], amountRial: number, date = "2026-12-09") {
  const suggestions = suggestDepositMatches({
    deposit: { amount_rial: amountRial, tx_date: date, counterparty_card: null, counterparty_name: null },
    customers: [],
    rules: [],
    openInvoices: open,
  });
  return autoConfirmChoice(suggestions, open, date);
}

test("a deposit matching exactly one recent invoice is confirmed automatically", () => {
  assert.deepEqual(choose(invoices, 168_000_000), { customerId: "c1", invoiceIds: ["i1"] });
});

test("an old invoice, two candidates or no exact amount stay for review", () => {
  // Invoice 8 days before the deposit.
  assert.equal(choose(invoices, 50_000_000), null);
  // Two customers with the same amount.
  assert.equal(
    choose([...invoices, { id: "i3", customer_id: "c3", invoice_number: "503", invoice_date: "2026-12-09", total_amount: 16_800_000 }], 168_000_000),
    null,
  );
  // Nothing adds up.
  assert.equal(choose(invoices, 100_000_000), null);
});
