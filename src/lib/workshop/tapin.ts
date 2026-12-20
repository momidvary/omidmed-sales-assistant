// Server only. No status-changing, payment, barcode or label endpoints.
import { normalizeIranMobile } from "../sms/melipayamak";
import { latin, type Order } from "./flow";
import {
  batchValue,
  type Dispatch,
  type Draft,
  type Parcel,
  type Region,
} from "./dispatch";

type ApiPath =
  | "customer/list"
  | "state/tree"
  | "order/post/register"
  | "order/post/get-status/bulk";
type Row = Record<string, unknown>;
export type TapinConfig = {
  shop: string;
  token: string;
  payment: string;
  service: string;
  insurance: string;
  tares: readonly number[];
};
export function tapinConfig(
  env: Record<string, string | undefined>,
): TapinConfig | null {
  const shop = env.TAPIN_SHOP_ID?.trim(),
    token = env.TAPIN_TOKEN?.trim();
  if (env.WORKSHOP_TAPIN !== "review" || !shop || !token) return null;
  return {
    shop,
    token,
    service: env.TAPIN_ORDER_TYPE ?? "",
    payment: env.TAPIN_PAY_TYPE ?? "",
    insurance: env.TAPIN_INSURANCE ?? "",
    tares: (env.TAPIN_TARE_GRAMS ?? "").split(",").map((n) => Number(n)),
  };
}
function row(x: unknown): Row {
  return x && typeof x === "object" && !Array.isArray(x) ? (x as Row) : {};
}
function str(x: unknown) {
  return typeof x === "string" || typeof x === "number" ? latin(String(x)) : "";
}
const norm = (s: string) =>
  s
    .replace(/ك/g, "ک")
    .replace(/ي/g, "ی")
    .replace(/[\s‌،,.-]+/g, "");
const pos = (n: number) => Number.isSafeInteger(n) && n > 0;
const arr = (v: unknown) => (Array.isArray(v) ? v.map(row) : []);
async function request(
  cfg: TapinConfig,
  path: ApiPath,
  params: Row,
  http: typeof fetch,
) {
  const response = await http(
    "https://api.tapin.ir/api/v2/public/" + path + "/",
    {
      method: "POST",
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(6000),
      headers: { "Content-Type": "application/json", Authorization: cfg.token },
      body: JSON.stringify(
        path === "state/tree" ? {} : { ...params, shop_id: cfg.shop },
      ),
    },
  );
  if (!response.ok) throw new Error("Tapin HTTP");
  const data = row(await response.json());
  if (str(row(data.returns).status) !== "200")
    throw new Error("Tapin rejected");
  return data.entries as unknown;
}
async function locations(cfg: TapinConfig, http: typeof fetch) {
  const tree = await request(cfg, "state/tree", {}, http);
  return arr(tree).map((r) => ({
    code: Number(r.code),
    title: str(r.title),
    cities: arr(r.cities).map((c) => ({
      code: Number(c.code),
      title: str(c.title),
    })),
  }));
}
export function emptyDraft(
  o: Order,
  cfg: TapinConfig,
  mobile: string | null,
): Draft {
  const boxes = o.task.pending!.boxes;
  return {
    destination: {
      mobile: mobile ?? "",
      first: "",
      last: "",
      postal: "",
      province: "",
      city: "",
      address: o.address ?? "",
    },
    service: cfg.service,
    payment: cfg.payment,
    insurance: cfg.insurance,
    tare: boxes.map((b) => cfg.tares[b.size - 1] || 0),
    values: boxes.map(() => (boxes.length === 1 ? batchValue(o) : 0)),
  };
}
export async function suggestions(
  o: Order,
  cfg: TapinConfig,
  mobile: string | null,
  http = fetch,
) {
  const draft = emptyDraft(o, cfg, mobile);
  const [regions, match] = await Promise.all([
    locations(cfg, http),
    mobile
      ? request(cfg, "customer/list", { mobile, count: 10, page: 1 }, http)
          .then(row)
          .catch(() => null)
      : null,
  ]);
  const data = arr(match?.list);
  // Never select the first of several recipients sharing a mobile.
  const c =
    data.length === 1 && Number(match?.total_count) === 1 ? data[0] : null;
  if (!c || !mobile || normalizeIranMobile(str(c.mobile)) !== mobile)
    return { draft, regions, matched: false };
  const dst = draft.destination;
  dst.first = str(c.first_name);
  dst.last = str(c.last_name);
  dst.city = str(c.city);
  dst.province = str(c.state);
  dst.postal = str(c.postal_code);
  const place = regions
    .find((p) => String(p.code) === dst.province)
    ?.cities.find((x) => String(x.code) === dst.city)?.title;
  const expected = norm(o.customer);
  const sameName =
    !!dst.last &&
    (expected === norm(dst.last) || expected === norm(dst.first + dst.last));
  const sameCity = !!place && norm(place) === norm(o.city ?? "");
  const sameAddress =
    !str(c.address) || norm(str(c.address)) === norm(dst.address);
  // The destination still needs owner review in Tapin. A short Holoo entry
  // (e.g. province only) is insufficient to prepare a parcel.
  const matched =
    sameName && sameCity && sameAddress && dst.address.trim().length >= 15;
  return { draft, regions, matched };
}
export function validate(o: Order, d: Draft, regions: Region[]) {
  const dest = d.destination;
  const boxes = o.task.pending!.boxes;
  if (
    !dest.first.trim() ||
    dest.first.length > 30 ||
    !dest.last.trim() ||
    dest.last.length > 40 ||
    !/^09[0-9]{9}$/.test(dest.mobile) ||
    !/^[1-9]\d{9}$/.test(dest.postal) ||
    /^(\d)\1{9}$/.test(dest.postal) ||
    dest.address.trim().length < 10 ||
    dest.address.length > 300 ||
    !regions.some(
      (p) =>
        pos(p.code) &&
        String(p.code) === dest.province &&
        p.cities.some((c) => pos(c.code) && String(c.code) === dest.city),
    )
  )
    return "نام، نشانی، کدپستی یا شهر گیرنده را تکمیل کنید.";
  if (
    !["1", "2"].includes(d.payment) ||
    !["1", "3", "5"].includes(d.service) ||
    !["0", "1"].includes(d.insurance)
  )
    return "روش پرداخت، بیمه و سرویس را انتخاب کنید.";
  if (
    !Array.isArray(d.tare) ||
    d.tare.length !== boxes.length ||
    boxes.some((b, i) => !pos(d.tare[i]) || d.tare[i] >= b.grams)
  )
    return "وزن بسته‌بندی خالی هر کارتن را مشخص کنید.";
  if (
    !Array.isArray(d.values) ||
    d.values.length !== boxes.length ||
    boxes.some((_, i) => !pos(d.values[i]) || !pos(d.values[i] * 10))
  )
    return "ارزش کالای هر کارتن را جدا وارد کنید.";
  const expected = batchValue(o);
  if (expected > 0 && d.values.reduce((a, b) => a + b, 0) !== expected)
    return "جمع ارزش کارتن‌ها باید با ارزش کالاهای این نوبت یکی باشد.";
  return "";
}
export function payload(o: Order, d: Draft, index: number, key: string) {
  const b = o.task.pending!.boxes[index];
  const dst = d.destination;
  return {
    register_type: 0,
    manual_id: key.replace(/-/g, "") + "-" + (index + 1),
    mobile: dst.mobile,
    address: dst.address.trim(),
    postal_code: dst.postal,
    first_name: dst.first.trim(),
    last_name: dst.last.trim(),
    province_code: Number(dst.province),
    city_code: Number(dst.city),
    phone: null,
    email: null,
    employee_code: -1,
    order_type: Number(d.service),
    pay_type: Number(d.payment),
    box_id: b.size,
    packet_type: 2,
    non_standard_package: false,
    package_weight: d.tare[index],
    pre_paid_price: 0,
    packaging_price: 0,
    has_insurance: d.insurance === "1",
    description:
      "فاکتور " +
      o.no +
      " • کارتن " +
      (index + 1) +
      " از " +
      o.task.pending!.boxes.length,
    products: [
      {
        title: "لوازم فیزیوتراپی • فاکتور " + o.no,
        count: 1,
        discount: 0,
        price: d.values[index] * 10,
        weight: b.grams - d.tare[index],
        product_id: null,
      },
    ],
  };
}
export function parseParcel(entry: Row): Parcel {
  const id = str(entry.id),
    number = Number(entry.order_id),
    code = str(entry.status),
    barcode = str(entry.barcode);
  if (!id || !pos(number))
    return { stage: "unknown", reason: "شناسهٔ معتبر از تاپین دریافت نشد." };
  if (["-1", "0"].includes(code) && !barcode)
    return { stage: "review", id, number };
  if (["1", "2", "5"].includes(code) && barcode)
    return { stage: "approved", id, number };
  return {
    stage: "check",
    id,
    number,
    reason: "وضعیت یا بارکد را در پنل تاپین بررسی کنید.",
  };
}
export async function processDispatch(
  o: Order,
  cfg: TapinConfig | null,
  mobile: string | null,
  input?: Draft,
  sync = false,
  http = fetch,
): Promise<Dispatch> {
  const active = o.task.pending!.tapin!;
  const result: Dispatch = {
    key: active.key,
    attempted: active.attempted,
    shop: active.shop ?? cfg?.shop,
    parcels: structuredClone(active.parcels),
  };
  const fail = (stage: Parcel["stage"], reason: string) => {
    result.parcels = result.parcels.map((p, i) =>
      o.task.pending!.boxes[i].handedAt ? p : { ...p, stage, reason },
    );
    return result;
  };
  if (!cfg || (active.shop && active.shop !== cfg.shop))
    return fail("setup", "اتصال یا شناسهٔ فروشگاه را بررسی کنید.");
  if (sync) {
    try {
      const orders = result.parcels
        .filter((p) => p.id)
        .map((p) => ({ id: p.id }));
      const rows = arr(
        row(await request(cfg, "order/post/get-status/bulk", { orders }, http))
          .list,
      );
      result.parcels = result.parcels.map((p, i) => {
        if (o.task.pending!.boxes[i].handedAt) return p;
        const match =
          p.id &&
          rows.find(
            (r) => str(r.id) === p.id && Number(r.order_id) === p.number,
          );
        return match
          ? parseParcel(match)
          : {
              ...p,
              stage: "unknown",
              reason: "اطلاعات کارتن را در پنل کنترل کنید.",
            };
      });
      return result;
    } catch {
      return fail("unknown", "استعلام انجام نشد. دوباره وضعیت را بگیرید.");
    }
  }
  if (active.parcels.every((p) => p.id))
    return fail("check", "برای این نوبت قبلاً مرسوله ثبت شده است.");
  let draft: Draft;
  try {
    const fallback = input
      ? { draft: input, regions: await locations(cfg, http), matched: true }
      : await suggestions(o, cfg, mobile, http);
    draft = fallback.draft;
    if (!fallback.matched)
      return fail("missing", "مشخصات گیرنده نیاز به تأیید شما دارد.");
    const problem = validate(o, draft, fallback.regions);
    if (problem) return fail("missing", problem);
  } catch {
    return fail("missing", "اطلاعات گیرنده یا ارتباط با تاپین را بررسی کنید.");
  }
  result.attempted = true;
  const start = Date.now();
  for (let i = 0; i < result.parcels.length; i++) {
    if (result.parcels[i].id) {
      result.parcels[i].stage = "check";
      continue;
    }
    if (Date.now() - start > 30000) {
      result.parcels[i] = {
        stage: "unknown",
        reason: "مهلت ثبت پایان یافت. پنل را بررسی کنید.",
      };
      continue;
    }
    try {
      const response = row(
        await request(
          cfg,
          "order/post/register",
          payload(o, draft, i, result.key),
          http,
        ),
      );
      const parcel = parseParcel(response);
      // A previous order returned for a repeated manual_id can already be
      // approved. Never promote it based on the creation response alone.
      if (parcel.stage === "approved") {
        parcel.stage = "check";
        parcel.reason = "وضعیت این مرسوله را دوباره از تاپین بگیرید.";
      }
      result.parcels[i] = parcel;
    } catch {
      result.parcels[i] = {
        stage: "unknown",
        reason: "ثبت تأیید نشد. ابتدا پنل تاپین را بررسی کنید.",
      };
    }
  }
  return result;
}
