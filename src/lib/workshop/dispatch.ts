import type { Order, Batch } from "./flow";

export type Stage =
  "queue" | "setup" | "missing" | "unknown" | "review" | "approved" | "check";
export type Parcel = {
  stage: Stage;
  id?: string;
  number?: number;
  reason?: string;
};
export type Dispatch = {
  key: string;
  parcels: Parcel[];
  startedAt?: string;
  attempted?: boolean;
  shop?: string;
};
export type Destination = {
  first: string;
  last: string;
  mobile: string;
  address: string;
  postal: string;
  province: string;
  city: string;
};
export type Draft = {
  destination: Destination;
  service: string;
  payment: string;
  insurance: string;
  tare: number[];
  values: number[];
};
export type Region = {
  code: number;
  title: string;
  cities: { code: number; title: string }[];
};

export const labels: Record<Stage, string> = {
  queue: "در صف ثبت تاپین",
  setup: "اتصال تاپین فعال نیست",
  missing: "نیاز به تکمیل اطلاعات",
  unknown: "نتیجه نامشخص",
  review: "تحت بررسی تاپین",
  approved: "تأیید در تاپین",
  check: "نیاز به بررسی در پنل",
};
export function phase(batch: Batch) {
  const entries = batch.tapin?.parcels;
  if (!entries?.length) return "آمادهٔ ارسال";
  for (const state of [
    "unknown",
    "check",
    "missing",
    "setup",
    "queue",
    "review",
    "approved",
  ] as const)
    if (entries.some((p) => p.stage === state)) return labels[state];
  return "وضعیت نامشخص";
}
export const canReopen = (b: Batch) =>
  !b.boxes.some((x) => x.handedAt) &&
  (!b.tapin ||
    (!b.tapin.attempted &&
      b.tapin.parcels.every(
        (p) => !p.id && (p.stage === "setup" || p.stage === "missing"),
      )));
export const canHand = (b: Batch, index: number) =>
  !!b.boxes[index] &&
  !b.boxes[index].handedAt &&
  (!b.tapin ||
    (b.tapin.parcels.every((p) => p.id) &&
      b.tapin.parcels[index]?.stage === "approved"));
export function batchValue(o: Order) {
  const batch = o.task.pending;
  if (!batch) return 0;
  // Do not assume how a whole-invoice discount was distributed.
  if (o.discount) return 0;
  return Math.round(
    o.lines.reduce(
      (sum, l, i) =>
        sum + ((l.lineTotal ?? l.qty * l.price) * batch.quantities[i]) / l.qty,
      0,
    ),
  );
}
export function queueDispatch(b: Batch, key: string, at: string): Dispatch {
  const prev = b.tapin;
  return {
    key: prev?.key ?? key,
    shop: prev?.shop,
    attempted:
      prev?.attempted ||
      !!prev?.startedAt ||
      prev?.parcels.some((p) => !!p.id || p.stage === "unknown"),
    startedAt: at,
    parcels: b.boxes.map((box, i) =>
      box.handedAt && prev
        ? prev.parcels[i]
        : { ...prev?.parcels[i], stage: "queue", reason: undefined },
    ),
  };
}
export function defects(orders: Order[]) {
  return orders
    .filter((o) => o.task.issues.length > 0 || o.previousDefect)
    .sort(
      (a, b) =>
        a.date.localeCompare(b.date) ||
        a.no.localeCompare(b.no, "fa", { numeric: true }),
    );
}
export function shippingAddress(address?: string | null, city?: string | null) {
  const place = city?.trim(),
    line = address?.trim();
  if (!line || /^[-.۰0\s]+$/.test(line) || line === place) return "";
  return place && !line.startsWith(place) ? place + "، " + line : line;
}
