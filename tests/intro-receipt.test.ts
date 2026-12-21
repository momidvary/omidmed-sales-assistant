import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { sendTrackedSms, SmsProviderError } from "../src/lib/sms/melipayamak";
import { checkMeliPayamakDelivery, checkSingleDelivery, classifyDelivery } from "../src/lib/sms/melipayamak-delivery";
import { deliveryLabel, receiptCounts, validReceipt } from "../src/lib/sms/receipt";

const msg = { sender: "5000123", to: "09120000000", text: "پیام آزمایشی\nلغو11" };
const largeId = "1234567890123456789";

test("past introductions without a receipt never imply handset delivery, and 100 requests do not close the composer", () => {
  const prior = { request_success: true, delivery_status: "accepted", provider_rec_id: null };
  assert.match(deliveryLabel(prior), /بدون شناسه/);
  const recent = { ...prior, provider_rec_id: largeId };
  assert.deepEqual(receiptCounts([...Array(100).fill(prior), recent,
    { ...recent, delivery_status: "delivered" }, { ...recent, delivery_status: "undelivered" },
    { ...prior, request_success: false, delivery_status: "rejected" },
    { ...prior, request_success: false, delivery_status: "unknown" }]),
  { delivered: 1, undelivered: 1, pending: 1, unknown: 101, rejected: 1 });
  for (const id of ["0", "-1", "35", "null", "NaN", "[object Object]"]) assert.equal(validReceipt(id), false);
  const page = readFileSync("src/app/sales/intro/page.tsx", "utf8");
  assert.doesNotMatch(page, /DAILY_LIMIT|placesLeft|ارسال بعدی از فردا/);
  assert.match(page, /selected\.mobile && selected\.ready &&/);
  const queue = readFileSync("src/app/sales/intro/queue.ts", "utf8");
  assert.match(queue, /byCustomer\.get\(customer.id\)/);
  assert.match(queue, /byMobile\.get\(mobile\)/);
});

test("advertising sender is preserved, panel codes explained, no fallback on uncertainty", async (t) => {
  const old = { ...process.env };
  t.after(() => { process.env = old; });
  process.env.MELIPAYAMAK_USERNAME = "demo";
  process.env.MELIPAYAMAK_PANEL_API_KEY = "fixture";
  process.env.MELIPAYAMAK_API_TOKEN = "fixture";
  const replies = [
    '{"RetStatus":1,"Value":1234567890123456789}',
    '{"RetStatus":1,"Value":"35"}',
    '{"RetStatus":1,"Value":"14"}',
    '{"RetStatus":1,"StrRetStatus":"Ok"}',
    '<html></html>',
  ];
  const mock = t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    assert.equal(url, "https://rest.payamak-panel.com/api/SendSMS/SendSMS");
    const form = new URLSearchParams(String(init.body));
    assert.equal(form.get("from"), msg.sender);
    assert.equal(form.get("to"), msg.to);
    assert.equal(form.get("text"), msg.text);
    assert.equal(form.has("bodyId"), false);
    return new Response(replies.shift());
  });
  assert.equal((await sendTrackedSms(msg)).recId, largeId);
  const blocked = await sendTrackedSms(msg);
  assert.equal(blocked.success, false);
  assert.match(blocked.status, /مسدود/);
  assert.match((await sendTrackedSms(msg)).status, /لینک/);
  for (let i=0; i<2; i++) await assert.rejects(sendTrackedSms(msg),
    (e: unknown) => e instanceof SmsProviderError && e.ambiguous);
  assert.equal(mock.mock.callCount(), 5);
});

test("console-only trackable sends protect a missing or contradictory receipt from retries", async t => {
  const old = { ...process.env };
  t.after(() => { process.env = old; });
  delete process.env.MELIPAYAMAK_USERNAME;
  process.env.MELIPAYAMAK_API_TOKEN = "fixture";
  const replies = [
    { status: "عملیات موفق" }, { success: false, recIds: [largeId] },
    { status: "عملیات موفق", recIDs: [largeId] }, { recIds: [14] },
  ];
  t.mock.method(globalThis, "fetch", async () => new Response(JSON.stringify(replies.shift())));
  for (let i=0; i<2; i++) await assert.rejects(sendTrackedSms(msg),
    (e: unknown) => e instanceof SmsProviderError && e.ambiguous);
  assert.equal((await sendTrackedSms(msg)).recId, largeId);
  assert.equal((await sendTrackedSms(msg)).success, false);
});

test("receipt lookup uses exact id, never treats carrier acknowledgment as delivered", async t => {
  const responses = ["8", "1", "35", "-1"];
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    assert.match(url, /\/GetDeliveries2$/);
    assert.deepEqual(JSON.parse(String(init.body)), { recID: largeId });
    return new Response(JSON.stringify({ RetStatus: 1, Value: responses.shift() }));
  });
  assert.equal((await checkSingleDelivery(largeId)).deliveryStatus, "accepted");
  assert.equal((await checkSingleDelivery(largeId)).deliveryStatus, "delivered");
  assert.equal((await checkSingleDelivery(largeId)).deliveryStatus, "undelivered");
  await assert.rejects(checkSingleDelivery(largeId));
  assert.equal(classifyDelivery("تحویل شده به مخابرات"), "accepted");
  assert.equal(classifyDelivery("تحویل شده", "8"), "accepted");
  assert.equal(classifyDelivery("رسیده به گوشی", "300"), "undelivered");
});

test("partial or missing batch results cannot mark the wrong number delivered", async t => {
  const old = { ...process.env };
  t.after(() => { process.env = old; });
  process.env.MELIPAYAMAK_API_TOKEN = "fixture";
  const replies = [{ status: "تحویل شده" }, { resultsAsCode: [1] }, { resultsAsCode: [1, 16] }];
  t.mock.method(globalThis, "fetch", async () => new Response(JSON.stringify(replies.shift())));
  const ids = [largeId,"1234567890123456790"];
  await assert.rejects(checkMeliPayamakDelivery(ids));
  await assert.rejects(checkMeliPayamakDelivery(ids));
  assert.deepEqual((await checkMeliPayamakDelivery(ids)).map(x => x.deliveryStatus), ["delivered", "undelivered"]);
});
