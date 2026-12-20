import test from "node:test";
import assert from "node:assert/strict";
import {
  advance,
  canPack,
  completed,
  checkable,
  remaining,
  available,
  targets,
  needsOwner,
  freshTask,
  message,
  latin,
  type Order,
  type Command,
  type Role,
} from "../src/lib/workshop/flow";
import {
  priorStartStatus,
  startStatus,
  configuredBody,
  failureStatus,
} from "../src/lib/workshop/notifications";

function invoice(): Order {
  return {
    id: "demo",
    no: "3022",
    customer: "نمونه",
    date: "2026-12-01",
    registered: null,
    signature: "a",
    revision: 0,
    lines: [
      { sku: "a", unit: "جفت", name: "پد", price: 40, qty: 200 },
      { sku: "b", unit: "عدد", name: "ملحفه", price: 64, qty: 100 },
    ],
    charges: [{ sku: "x", unit: "", name: "حمل", price: 100, qty: 1 }],
    total: 14500,
    task: freshTask(),
  };
}
const next = (o: Order, command: Command, role: Role = "work") =>
  advance(o, command, role, "2026-12-02T10:00:00Z", "id" + o.revision);
const tick = (o: Order, row: number, checked = true) =>
  next(o, { type: "tick", row, checked });
const ready = () => tick(tick(invoice(), 0), 1);
const carton = { grams: 10000, size: 9 };
const pack: Command = { type: "pack", boxes: [carton] };
const hand: Command = { type: "handover", index: 0 };
const short: Command = {
  type: "short",
  issue: { row: 1, missing: 20, note: "یادداشت داخلی" },
};
const allow = (quantities: number[]): Command => ({
  type: "decide",
  plan: { quantities, note: "" },
});

test("only the first check starts an order, even after undo, re-check or a late row", () => {
  const a = invoice();
  assert.equal(a.task.notices.length, 0);
  const b = tick(a, 1);
  assert.equal(a.task.started, false);
  assert.equal(b.task.notices[0].kind, "preparing");
  assert.throws(() => tick(b, 1));
  const c = tick(tick(tick(b, 1, false), 0), 1);
  assert.equal(c.task.notices.length, 1);
  assert.equal(canPack(c), true);
  assert.throws(() => tick(a, 2)); // transport fee
  assert.throws(() => tick({ ...a, changed: true }, 0));
  assert.throws(() => next(b, pack));
});

test("registration or uncertain outcomes suppress the workshop start, previews use no default pattern", () => {
  assert.equal(startStatus("sent"), "covered");
  for (const s of [
    "unknown",
    "sending",
    "workshop_claimed",
    "skipped_duplicate",
    "baseline",
    "unexpected",
  ])
    assert.equal(startStatus(s), "unknown");
  assert.equal(startStatus(null), null);
  assert.equal(startStatus("failed"), null);
  assert.equal(configuredBody("shipped", {}), null);
  assert.equal(
    configuredBody("partial", { MELIPAYAMAK_PATTERN_WORKSHOP_SENT: "321" }),
    null,
  );
  assert.equal(
    configuredBody("shipped", { MELIPAYAMAK_PATTERN_WORKSHOP_SENT: "321" }),
    321,
  );
  assert.equal(failureStatus("کد خطا 2"), "credit");
  assert.equal(failureStatus("کد خطا -2"), "failed");
  assert.equal(latin(" ۲٫۵۰ "), "2.50");
});

test("only handover of the last physical carton can announce dispatch", () => {
  const a = next(ready(), {
    type: "pack",
    boxes: [
      { ...carton, handedAt: "spoof" },
      { grams: 2500, size: 7 },
    ],
  });
  assert.equal(a.task.pending?.boxes[0].handedAt, undefined);
  assert.equal(a.task.notices.length, 1);
  assert.throws(() => next(a, hand));
  assert.throws(() => next(a, short));
  const b = next(a, hand, "send");
  assert.equal(b.task.notices.length, 1);
  assert.equal(completed(b), false);
  assert.throws(() => next(b, { type: "reopen" }));
  assert.throws(() => next(b, hand, "send"));
  const c = next(b, { type: "handover", index: 1 }, "send");
  assert.equal(completed(c), true);
  assert.deepEqual(
    c.task.notices.map((n) => n.kind),
    ["preparing", "shipped"],
  );
  const msg = message(c.task.notices[1], c.no);
  assert.deepEqual(msg.args, ["۳۰۲۲", "۲"]);
  assert.match(msg.text, /۲ کارتن تحویل پست شد/);
  assert.throws(() => next(c, hand, "owner"));
});

test("invalid carton measurements are blocked, legitimate revisions produce no extra start", () => {
  for (const box of [
    { grams: 0, size: 9 },
    { grams: 1000, size: 0 },
    { grams: 30001, size: 4 },
    { grams: 2.5, size: 8 },
  ]) {
    assert.throws(() => next(ready(), { type: "pack", boxes: [box] }));
  }
  assert.throws(() => next(ready(), { type: "pack", boxes: [] }));
  assert.throws(() => next(ready(), pack, "send"));
  const edited = next(next(ready(), pack), { type: "reopen" });
  assert.equal(canPack(edited), true);
  assert.equal(next(edited, pack).task.notices.length, 1);
});

test("shortage requires the owner's exact quantities, remainder needs fresh approval", () => {
  const a = next(ready(), short);
  assert.ok(needsOwner(a));
  assert.equal(checkable(a), false);
  assert.throws(() => next(a, pack));
  assert.deepEqual(available(a), [200, 80]);
  const plan = allow([200, 80]);
  assert.throws(() => next(a, plan));
  assert.throws(() => next(a, plan, "send"));
  for (const q of [[200, 81], [200, 0.5], [200], [0, 0], [201, 80]])
    assert.throws(() => next(a, allow(q), "owner"));
  const b = next(a, plan, "owner");
  assert.deepEqual(targets(b), [200, 80]);
  assert.equal(canPack(b), false);
  const first = next(next(tick(b, 1), pack), hand, "send");
  assert.deepEqual(remaining(first), [0, 20]);
  assert.equal(first.task.notices[1].kind, "partial");
  assert.ok(!message(first.task.notices[1], first.no).text.includes("داخلی"));
  assert.equal(completed(first), false);
  assert.throws(() => tick(first, 1));
  const resolved = next(first, { type: "resolve", row: 1 });
  const checked = tick(resolved, 1);
  assert.throws(() => next(checked, pack));
  const approved = next(checked, allow([0, 20]), "owner");
  const last = next(next(approved, pack), hand, "owner");
  assert.equal(completed(last), true);
  assert.deepEqual(
    last.task.notices.map((n) => n.kind),
    ["preparing", "partial", "remainder"],
  );
});

test("an edit to an approved shortage cancels permission, a hold stays blocked", () => {
  assert.throws(() =>
    next(invoice(), {
      type: "short",
      issue: { row: 1, missing: 0.1, note: "" },
    }),
  );
  const held = next(
    next(invoice(), short),
    { type: "decide", plan: null },
    "owner",
  );
  assert.throws(() => tick(held, 0));
  const approved = next(held, allow([200, 80]), "owner");
  const changed = next(approved, {
    type: "short",
    issue: { row: 0, missing: 10, note: "" },
  });
  assert.equal(changed.task.permission, undefined);
  assert.equal(checkable(changed), false);
  assert.throws(() => next(changed, pack));
});

test("a manual registration or production start on the same invoice suppresses another start", () => {
  const reg = {
    message_text:
      "سفارش شما با شماره ۳۰۲۲ ثبت شد و هم‌اکنون در حال پردازش است.",
    request_success: true,
    delivery_status: "accepted",
  };
  const production = {
    ...reg,
    message_text: "سفارش شما با فاکتور شماره ٣٠٢٢ وارد مرحله تولید شد.",
  };
  const uncertain = {
    ...reg,
    request_success: false,
    delivery_status: "unknown",
  };
  assert.equal(priorStartStatus("3022", [reg]), "covered");
  assert.equal(priorStartStatus("3022", [production]), "covered");
  assert.equal(priorStartStatus("302", [reg, production]), null);
  assert.equal(priorStartStatus("3022", [uncertain]), "unknown");
  assert.equal(priorStartStatus("3022", [uncertain, reg]), "covered");
  assert.equal(
    priorStartStatus("3022", [{ ...uncertain, delivery_status: "rejected" }]),
    null,
  );
});

import {
  canHand,
  defects,
  phase,
  queueDispatch,
  shippingAddress,
  type Draft,
} from "../src/lib/workshop/dispatch";
import {
  parseParcel,
  processDispatch,
  tapinConfig,
  type TapinConfig,
} from "../src/lib/workshop/tapin";

test("the open issues list counts invoices, keeps the oldest first and removes only resolved issues", () => {
  const a = next(invoice(), short);
  const b = next(a, { type: "short", issue: { row: 0, missing: 1, note: "" } });
  const older = { ...a, id: "old", date: "2026-11-30" };
  assert.deepEqual(
    defects([invoice(), b, older]).map((o) => o.id),
    ["old", "demo"],
  );
  const one = next(b, { type: "resolve", row: 0 });
  assert.deepEqual(
    defects([one])[0].task.issues.map((i) => i.row),
    [1],
  );
  assert.equal(defects([next(one, { type: "resolve", row: 1 })]).length, 0);
  assert.equal(
    defects([{ ...invoice(), changed: true, previousDefect: true }]).length,
    1,
  );
  assert.equal(
    shippingAddress(" تهران، میدان نمونه ", "تهران"),
    "تهران، میدان نمونه",
  );
  assert.equal(shippingAddress("", "تهران"), "");
  assert.equal(shippingAddress("تهران", "تهران"), "");
});

const cfg: TapinConfig = {
  shop: "store-id",
  token: "test-token",
  payment: "2",
  service: "1",
  insurance: "0",
  tares: [0, 0, 0, 0, 0, 0, 0, 0, 360],
};
const mobile = "09120000000";
const destination = {
  first: "آزمایشی",
  last: "نمونه",
  mobile,
  address: "تهران، خیابان نمونه، پلاک ۱۲",
  postal: "1345612345",
  province: "1",
  city: "2",
};
const sampleDraft: Draft = {
  destination,
  payment: "2",
  service: "1",
  insurance: "0",
  tare: [360, 180],
  values: [10000, 4400],
};
function packed(count = 1) {
  const order = next(
    { ...ready(), city: "تهران", address: destination.address },
    { type: "pack", boxes: [carton, { size: 7, grams: 2500 }].slice(0, count) },
  );
  const batch = order.task.pending!;
  batch.tapin = queueDispatch(
    batch,
    "0088b936-068b-4943-b5a3-3164088337c6",
    "2026-12-01T10:00:00Z",
  );
  return order;
}
function fakeTapin(scenario = "") {
  const requests: { path: string; data: Record<string, unknown> }[] = [];
  let created = 0;
  const http: typeof fetch = async (url, options) => {
    const path = String(url).split("/public/")[1];
    const data = JSON.parse(String(options?.body));
    requests.push({ path, data });
    assert.equal(
      new Headers(options?.headers).get("Authorization"),
      "test-token",
    );
    assert.equal(options?.redirect, "error");
    assert.equal(options?.method, "POST");
    let entries: unknown;
    if (path === "state/tree/")
      entries = [
        { code: 1, title: "تهران", cities: [{ code: 2, title: "تهران" }] },
      ];
    else if (path === "customer/list/")
      entries = {
        list: [
          {
            mobile,
            first_name: "آزمایشی",
            last_name: "نمونه",
            postal_code: destination.postal,
            state: 1,
            city: 2,
          },
        ],
        total_count: scenario === "multiple" ? 2 : 1,
      };
    else if (path === "order/post/register/") {
      created++;
      if (scenario === "timeout" || (scenario === "partial" && created === 2))
        throw new Error("test timeout");
      entries = {
        id: "ref" + created,
        order_id: 100 + created,
        status: 0,
        barcode: "",
      };
    } else if (path === "order/post/get-status/bulk/") {
      entries = {
        list: [{ id: "ref1", order_id: 101, status: 1, barcode: "1234567" }],
      };
    } else throw new Error("unexpected endpoint");
    return Response.json({ returns: { status: 200 }, entries });
  };
  return { http, requests };
}
test("automatic registration is review only, guarded by unique contact, measured weight and shop", async () => {
  const o = packed();
  const { http, requests } = fakeTapin();
  const result = await processDispatch(o, cfg, mobile, undefined, false, http);
  assert.equal(result.parcels[0].stage, "review");
  assert.equal(result.parcels[0].number, 101);
  assert.equal(requests.length, 3);
  const request = requests.find((r) => r.path === "order/post/register/")!.data;
  assert.equal(request.register_type, 0);
  assert.equal(request.shop_id, cfg.shop);
  assert.equal(request.package_weight, 360);
  assert.deepEqual(request.products, [
    {
      title: "لوازم فیزیوتراپی • فاکتور 3022",
      count: 1,
      discount: 0,
      price: 144000,
      weight: 9640,
      product_id: null,
    },
  ]);
  assert.ok(!JSON.stringify(request).includes(cfg.token));
  assert.equal(requests.filter((r) => r.path.includes("status")).length, 0);
});

test("incomplete or conflicting customer or shipping data never creates a Tapin parcel", async () => {
  for (const [o, config, scenario] of [
    [packed(), cfg, "multiple"],
    [{ ...packed(), address: "تهران" }, cfg, ""],
    [{ ...packed(), city: "قم" }, cfg, ""],
    [packed(), { ...cfg, tares: [] }, ""],
    [packed(), { ...cfg, payment: "" }, ""],
    [packed(2), cfg, ""],
    [packed(), null, ""],
  ] as const) {
    const { http, requests } = fakeTapin(scenario);
    const r = await processDispatch(o, config, mobile, undefined, false, http);
    assert.equal(r.parcels[0].stage, config ? "missing" : "setup");
    assert.equal(
      requests.some((r) => r.path === "order/post/register/"),
      false,
    );
  }
  assert.equal(tapinConfig({ TAPIN_TOKEN: "x", TAPIN_SHOP_ID: "y" }), null);
  assert.equal(
    tapinConfig({ WORKSHOP_TAPIN: "review", TAPIN_SHOP_ID: "x" }),
    null,
  );
});

test("each box uses a stable, distinct manual_id. Unknown outcomes are never marked as registered", async () => {
  const o = packed(2);
  const { http, requests } = fakeTapin("partial");
  const result = await processDispatch(
    o,
    cfg,
    mobile,
    sampleDraft,
    false,
    http,
  );
  assert.deepEqual(
    result.parcels.map((p) => p.stage),
    ["review", "unknown"],
  );
  const writes = requests.filter((r) => r.path === "order/post/register/");
  assert.notEqual(writes[0].data.manual_id, writes[1].data.manual_id);
  assert.equal(writes[1].data.register_type, 0);
  const batch = o.task.pending!;
  batch.tapin = result;
  assert.throws(() => next(o, { type: "reopen" }));
  assert.throws(() => next(o, { type: "tapin", draft: sampleDraft }, "work"));
  assert.throws(() => next(o, { type: "tapin", draft: sampleDraft }, "send"));
  const retry = next(o, { type: "tapin", draft: sampleDraft }, "owner");
  const mock = fakeTapin("timeout");
  await processDispatch(retry, cfg, mobile, sampleDraft, false, mock.http);
  const retried = mock.requests.filter(
    (r) => r.path === "order/post/register/",
  );
  assert.equal(retried.length, 1);
  assert.equal(retried[0].data.manual_id, writes[1].data.manual_id);
});
test("status lookup never approves or charges. No handover or shipment SMS during review", async () => {
  const o = packed();
  const batch = o.task.pending!;
  batch.tapin = await processDispatch(
    o,
    cfg,
    mobile,
    undefined,
    false,
    fakeTapin().http,
  );
  assert.equal(phase(batch), "تحت بررسی تاپین");
  assert.equal(canHand(batch, 0), false);
  assert.throws(() => next(o, hand, "owner"));
  assert.throws(() => next(o, { type: "tapin", sync: true }, "work"));
  assert.throws(() => next(o, { type: "tapin" }, "owner"));
  const poll = next(o, { type: "tapin", sync: true }, "owner");
  const { http, requests } = fakeTapin();
  poll.task.pending!.tapin = await processDispatch(
    poll,
    cfg,
    mobile,
    undefined,
    true,
    http,
  );
  assert.equal(requests.length, 1);
  assert.equal(requests[0].path, "order/post/get-status/bulk/");
  assert.equal(poll.task.notices.length, 1);
  assert.equal(canHand(poll.task.pending!, 0), true);
  assert.equal(next(poll, hand, "owner").task.notices[1].kind, "shipped");
  for (const [code, barcode] of [
    [0, "123"],
    [1, ""],
    [100, ""],
    [80, ""],
    [null, null],
  ]) {
    assert.equal(
      parseParcel({ id: "ref", order_id: 3, status: code, barcode }).stage,
      "check",
    );
  }
  assert.equal(
    parseParcel({ id: "ref", order_id: 3, status: -1, barcode: "" }).stage,
    "review",
  );
});

test("owner can set aside and restore previously shipped invoices without sending or touching work in progress", () => {
  const cmd = { type: "prior", archived: true } as const;
  const old = next(invoice(), cmd, "owner");
  assert.ok(completed(old));
  assert.equal(old.task.notices.length, 0);
  assert.equal(old.task.sent.length, 0);
  assert.throws(() => next(invoice(), cmd, "work"));
  assert.throws(() => next(tick(invoice(), 0), cmd, "owner"));
  assert.throws(() => next(next(invoice(), short), cmd, "owner"));
  assert.throws(() => tick(old, 0));
  assert.equal(
    completed(next(old, { type: "prior", archived: false }, "owner")),
    false,
  );
});
test("manual handover is only for the owner and can never bypass a pending or attempted Tapin registration", () => {
  const a = next(ready(), pack);
  const msg = { type: "handover", index: 0, manual: true } as const;
  const batch = a.task.pending!;
  batch.tapin = { key: "test", parcels: [{ stage: "setup" }] };
  assert.throws(() => next(a, msg, "work"));
  assert.throws(() => next(a, msg, "send"));
  assert.throws(() => next(a, hand, "owner"));
  const done = next(a, msg, "owner");
  assert.ok(completed(done));
  assert.equal(done.task.notices.at(-1)?.kind, "shipped");
  batch.tapin.attempted = true;
  assert.throws(() => next(a, msg, "owner"));
  batch.tapin = { key: "test", parcels: [{ stage: "review", id: "existing" }] };
  assert.throws(() => next(a, msg, "owner"));
});
