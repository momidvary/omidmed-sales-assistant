import test from "node:test";
import assert from "node:assert/strict";
import {
  receiptSince, receiptAudit, receiptGroup, matchesConfirmedMobile,
  retryAllowed,
  newerContactIds,
  hasLink,
  withoutLinks,
  failureHint,
  type DeliveryRow,
} from "../src/lib/sms/follow-up";
import { INTRO_OFFERS } from "../src/app/sales/intro/intro-copy";
import { pollRecentReceipts } from "../src/lib/sms/poll";
import type { SupabaseClient } from "@supabase/supabase-js";

const day = 86400000;
const now = Date.parse("2026-12-20T08:00:00Z");
const base: DeliveryRow = {
  source: "prospect_intro",
  customer_id: "a",
  recipient: "09120000000",
  id: "original",
  mode: "simple",
  created_at: new Date(now - day).toISOString(),
  provider_rec_id: "1234567890123456789",
  retry_of: null,
  request_success: true,
  delivery_status: "undelivered",
  provider_status: "نرسیده به گوشی (کد 2)",
};

test("only recent definitive, correctable failures can be reviewed for a second send", () => {
  assert.equal(retryAllowed(base, now), true);
  assert.equal(
    retryAllowed(
      { ...base, provider_status: "نرسیده به مخابرات (کد 16)" },
      now,
    ),
    true,
  );
  for (const patch of [
    { delivery_status: "accepted" },
    { delivery_status: "unknown" },
    { delivery_status: "delivered" },
    { provider_rec_id: null },
    { provider_status: "نامشخص" },
    { provider_status: "مسدود (کد 35)" },
    { mode: "pattern" },
    { retry_of: "earlier" },
    { source: "campaign" },
    { source: "accounting" },
    { created_at: new Date(now - 8 * day).toISOString() },
  ])
    assert.equal(retryAllowed({ ...base, ...patch }, now), false);
  const rejected = {
    ...base,
    delivery_status: "rejected",
    provider_rec_id: null,
    request_success: false,
  };
  assert.ok(
    retryAllowed({ ...rejected, provider_status: "لینک رد شد (کد 14)" }, now),
  );
  assert.equal(
    retryAllowed({ ...rejected, provider_status: "خطا (کد 35)" }, now),
    false,
  );
  assert.match(
    failureHint({ ...rejected, provider_status: "خطا (کد 35)" }),
    /مسدود/,
  );
});

test("later contact blocks stale retries across both contact ID and normalized numbers", () => {
  const latest = {
    ...base,
    id: "new",
    delivery_status: "unknown",
    created_at: new Date(now).toISOString(),
  };
  assert.ok(
    newerContactIds([
      base,
      { ...latest, customer_id: "b", recipient: "+98 912 000 0000" },
    ]).has("original"),
  );
  assert.ok(
    newerContactIds([base, { ...latest, recipient: "09120000001" }]).has(
      "original",
    ),
  );
  assert.ok(
    !newerContactIds([
      base,
      { ...latest, customer_id: "b", recipient: "09120000001" },
    ]).has("original"),
  );
});

test("default introductions keep the WhatsApp contact without a URL", () => {
  for (const offer of INTRO_OFFERS) {
    assert.equal(hasLink(offer.text), false);
    assert.ok(offer.text.includes("۰۹۰۲۲۵۹۴۸۸۰"));
  }
  assert.equal(
    withoutLinks("تماس https://wa.me/989120000000\nexample.ir"),
    "تماس 09120000000",
  );
});

test("poll asks for delivery only and isolates an invalid or unavailable report", async (t) => {
  const rows = [
    "1234567890123456789",
    "2234567890123456789",
    null,
    "3234567890123456789",
  ].map((id, i) => ({ id: String(i), provider_rec_id: id }));
  const writes: Record<string, unknown>[] = [];
  const owners: string[] = [];
  const db = {
    from(table: string) {
      assert.equal(table, "sms_messages");
      let values: Record<string, unknown> | undefined;
      let selected = rows;
      const chain = {
        select() {
          return chain;
        },
        gte() {
          return chain;
        },
        lte() {
          return chain;
        },
        or() {
          return chain;
        },
        eq(k: string, v: string) {
          if (k === "owner_id") owners.push(v);
          return chain;
        },
        not() {
          return chain;
        },
        order() {
          return chain;
        },
        limit() {
          return chain;
        },
        in(k: string, ids: string[]) {
          if (k === "id") selected = rows.filter((r) => ids.includes(r.id));
          return chain;
        },
        update(v: Record<string, unknown>) {
          values = v;
          return chain;
        },
        then(done: (r: { data: typeof rows }) => void) {
          if (values) writes.push(values);
          done({ data: selected });
        },
      };
      return chain;
    },
  } as unknown as SupabaseClient;
  const fn = t.mock.method(
    globalThis,
    "fetch",
    async (url: string, init: RequestInit) => {
      assert.match(url, /\/GetDeliveries2$/);
      const id = JSON.parse(String(init.body)).recID;
      if (id.startsWith("3")) throw new Error("Offline");
      return Response.json({ RetStatus: 1, Value: id[0] });
    },
  );
  const result = await pollRecentReceipts(db, "fixture");
  assert.deepEqual(result, {
    checked: 2,
    delivered: 1,
    undelivered: 1,
    pending: 0,
    errors: 1,
  });
  assert.equal(fn.mock.callCount(), 3);
  assert.equal(writes.length, 3);
  assert.equal(owners.length, 4);
  assert.ok(owners.every((v) => v === "fixture"));
  assert.ok(
    writes.some(
      (v) =>
        v.delivery_status === "undelivered" &&
        String(v.provider_status).includes("(کد 2)"),
    ),
  );
});

import { compareOutbox, inspectPanel } from "../src/lib/sms/panel-report";
const request = {
  recipient: "09120000000",
  message_text: "سلام\nلغو11",
  created_at: "2026-12-20T05:55:00Z",
  source: "prospect_intro",
};
const report = {
  Receiver: "989120000000",
  Body: "سلام لغو11",
  Sender: "50002",
  SendDate: "2026-12-20T09:25:00",
};
test("outbox reconciliation is bound to the exact sender, text, recipient and time and cannot imply delivery", () => {
  assert.equal(compareOutbox([request], [report], "50002").introMatches, 1);
  assert.equal(compareOutbox([request], [report], "50003").matched, 0);
  assert.equal(compareOutbox([request], [report, report], "50002").matched, 0);
  assert.equal(compareOutbox([request, request], [report], "50002").matched, 0);
  assert.equal(
    compareOutbox(
      [request],
      [{ ...report, SendDate: "2026-12-20T10:25:00" }],
      "50002",
    ).matched,
    0,
  );
});
test("panel check only calls read methods, never returns keys, raw reports or credit", async (t) => {
  const old = { ...process.env };
  t.after(() => {
    process.env = old;
  });
  process.env.MELIPAYAMAK_USERNAME = "fixture";
  process.env.MELIPAYAMAK_PANEL_API_KEY = "test-private";
  process.env.MELIPAYAMAK_SENDER = "50002";
  const urls: string[] = [];
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    urls.push(url.split("/").pop()!);
    if (url.endsWith("GetCredit"))
      return Response.json({ RetStatus: 1, Value: "92111" });
    const form = new URLSearchParams(String(init.body));
    assert.equal(form.get("count"), "100");
    assert.equal(form.get("location"), "2");
    assert.equal(form.get("from"), "50002");
    return Response.json({ RetStatus: 1, Data: [report] });
  });
  const result = await inspectPanel([request]);
  assert.match(result.report ?? "", /موجودی مثبت/);
  assert.deepEqual(urls, ["GetCredit", "GetMessages"]);
  assert.doesNotMatch(
    JSON.stringify(result),
    /test-private|92111|09120000000|سلام/,
  );
});

test("receipt audit keeps missing ids apart from a refusal and a confirmed delivery", () => {
  const unknown = {...base,delivery_status:"accepted",provider_rec_id:null};
  const refused = {...unknown, request_success:false,delivery_status:"rejected"};
  const delivered = {...base,delivery_status:"delivered"};
  const pending = {...base,delivery_status:"accepted"};
  const malformed = {...unknown,provider_rec_id:"100"};
  assert.equal(receiptGroup(refused),"other");
  assert.equal(receiptGroup(malformed),"missing");
  assert.equal(receiptGroup(unknown),"missing");
  assert.equal(receiptGroup(pending),"tracked");
  assert.deepEqual(receiptAudit([unknown,refused,base,delivered,pending,malformed]), {tracked:3,delivered:1,missing:2});
  assert.equal(retryAllowed(unknown,now),false);
  assert.equal(retryAllowed(malformed,now),false);
});
test("manual refresh and displayed date filters use Tehran midnight and the same week",()=>{
  const midnight = Date.parse("2026-12-20T20:30:00Z");
  assert.equal(receiptSince("today",midnight-1),"2026-12-20T00:00:00+03:30");
  assert.equal(receiptSince("today",midnight),"2026-12-21T00:00:00+03:30");
  assert.equal(receiptSince("week",midnight),"2026-12-13T20:30:00.000Z");
  assert.equal(receiptSince("all",midnight),null);
});
test("send target is the exact normalized number confirmed in the seller's UI",()=>{
  assert.equal(matchesConfirmedMobile("+۹۸۹۱۲-۰۰۰۰۰۰۰",base.recipient),true);
  for(const val of [null,undefined,"","09120000001",false]) assert.equal(matchesConfirmedMobile(val,base.recipient),false);
  assert.equal(matchesConfirmedMobile("",null),false);
});

test("code 11 is a generic text refusal, not an opt-out or a delivery report", async t => {
  const {sendTrackedSms} = await import("../src/lib/sms/melipayamak");
  const {isTextRejection11, isBlocked, confirmedRetry} = await import("../src/lib/sms/follow-up");
  const old = {...process.env};
  t.after(() => {process.env=old;});
  process.env.MELIPAYAMAK_USERNAME="fixture";
  process.env.MELIPAYAMAK_PANEL_API_KEY="test-private";
  const send = t.mock.method(globalThis,"fetch",async () => Response.json({
    Value:"11", RetStatus:1, StrRetStatus:"test-private",
  }));
  const r = await sendTrackedSms({to:"09120000000",sender:"50002",text:"test"});
  assert.equal(send.mock.callCount(),1);
  assert.equal(r.success,false);
  assert.equal(r.recId,null);
  assert.match(r.status,/RetStatus=1/);
  assert.doesNotMatch(r.status,/test-private/);
  const row = {...base,delivery_status:"rejected",provider_status:r.status,request_success:false,provider_rec_id:null};
  assert.ok(isTextRejection11(row));
  assert.equal(isBlocked(row),false);
  const {deliveryLabel} = await import("../src/lib/sms/receipt");
  assert.match(failureHint(row), /وضعیت ارسال/);
  assert.equal(deliveryLabel(row),"ارسال نشده (کد ۱۱)");
  assert.equal(confirmedRetry(row,undefined,now),false);
  assert.equal(confirmedRetry(row,"true",now),false);
  assert.equal(confirmedRetry(row,true,now),true);
  assert.equal(confirmedRetry({...row,retry_of:"original"},true,now),false);
  assert.equal(confirmedRetry({...row,provider_status:"(کد 35)"},true,now),false);
  const legacy = {...request,mode:"simple",delivery_status:"rejected",provider_status:"ارسال نشد. (کد 11)",provider_rec_id:null,request_success:false};
  const outbox = {...report,MsgID:1234567890};
  assert.equal(compareOutbox([legacy],[outbox],"50002").matched11,1);
  assert.equal(compareOutbox([legacy],[outbox,outbox],"50002").matched11,0);
  assert.equal(deliveryLabel(legacy),"ارسال نشده (کد ۱۱)");
  assert.equal(legacy.provider_rec_id,null);
  assert.ok(retryAllowed(row,now));
  assert.equal(isTextRejection11({...row,mode:"pattern"}),false);
  assert.equal(isTextRejection11({...row,delivery_status:"undelivered"}),false);
  assert.equal(isTextRejection11({...row,provider_status:"(کد 110)"}),false);
});

test("legacy and current moderation responses stay separate from definitive rejection and delivery", async () => {
  const {receiptState, deliveryLabel} = await import("../src/lib/sms/receipt");
  for (const [delivery_status, provider_status] of [
    ["rejected","ملی پیامک ارسال را نپذیرفت؛ کد خطا 7 (Ok)"],
    ["unknown","در انتظار بررسی (کد 7)"],
    ["rejected","متن حاوی واژهٔ فیلترشده است. (کد 7)"],
  ]) {
    const row = {...base,delivery_status,provider_status,provider_rec_id:null,request_success:false};
    assert.equal(receiptState(row),"unknown");
    assert.equal(retryAllowed(row,now),false);
    assert.match(deliveryLabel(row),/فیلتر/);
    assert.match(failureHint(row),/دوباره نفرستید/);
    assert.equal(receiptState({...row,provider_status:"کد خطا 70",delivery_status:"rejected"}),"rejected");
    assert.equal(receiptState({...row,delivery_status:"delivered"}),"delivered");
  }
});
