import {
  canHand,
  canReopen,
  phase,
  queueDispatch,
  type Dispatch,
  type Draft,
} from "./dispatch";
// Shared by the phone, offline walkthrough and authenticated server. Only the
// server can choose the role, read an invoice or commit a transition.
export type Role = "work" | "owner" | "send";
export type Item = {
  name: string;
  sku: string;
  qty: number;
  unit: string;
  price: number;
  lineTotal?: number;
};
export type Box = { grams: number; size: number; handedAt?: string };
export type Short = { row: number; missing: number; note: string };
export type Plan = { quantities: number[]; note: string };
export type Command =
  | { type: "prior"; archived: boolean }
  | { type: "tick"; row: number; checked: boolean }
  | { type: "short"; issue: Short }
  | { type: "resolve"; row: number }
  | { type: "decide"; plan: Plan | null }
  | { type: "pack"; boxes: Box[] }
  | { type: "reopen" }
  | { type: "tapin"; draft?: Draft; sync?: boolean }
  | { type: "handover"; index: number; manual?: boolean };

export type NoticeKind = "preparing" | "shipped" | "partial" | "remainder";
export type Notice = {
  id: string;
  kind: NoticeKind;
  count: number;
  at: string;
  status:
    | "preview"
    | "pending"
    | "accepted"
    | "unknown"
    | "failed"
    | "credit"
    | "noMobile"
    | "covered"
    | "setup";
};
export type Batch = { tapin?: Dispatch; boxes: Box[]; quantities: number[] };
export type Task = {
  prior?: boolean;
  ticks: boolean[];
  issues: Short[];
  started: boolean;
  review: boolean;
  permission?: Plan | null;
  pending?: Batch;
  sent: Batch[];
  log: { at: string; text: string; role: Role }[];
  notices: Notice[];
};
export type Order = {
  id: string;
  no: string;
  customer: string;
  address?: string;
  city?: string;
  previousDefect?: boolean;
  date: string;
  signature: string;
  lines: Item[];
  charges: Item[];
  total: number;
  discount?: number;
  revision: number;
  registered: string | null;
  changed?: boolean;
  task: Task;
};
export function freshTask(): Task {
  return {
    ticks: [],
    issues: [],
    started: false,
    review: false,
    sent: [],
    log: [],
    notices: [],
  };
}
export const fa = (n: number) =>
  n.toLocaleString("fa-IR", { maximumFractionDigits: 3 });
export const digits = (s: string) =>
  s.replace(/[0-9]/g, (d) => "۰۱۲۳۴۵۶۷۸۹"[Number(d)]);
export const latin = (s: string) =>
  s
    .trim()
    .replace(/[۰-۹]/g, (d) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(d)))
    .replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d)))
    .replace(/٫/g, ".");
const clean = (x: number) => Math.round(x * 1000) / 1000;
const valid = (x: number) => Number.isFinite(x) && x >= 0 && clean(x) === x;
export const quantityOK = (item: Item, x: number) =>
  valid(x) &&
  (!item.unit || !Number.isInteger(item.qty) || Number.isInteger(x));
const note = (x: string) => typeof x === "string" && x.length <= 180;
export const remaining = (o: Order) =>
  o.lines.map((l, i) =>
    clean(l.qty - o.task.sent.reduce((n, b) => n + b.quantities[i], 0)),
  );
export const available = (o: Order) =>
  remaining(o).map((n, i) =>
    clean(n - (o.task.issues.find((s) => s.row === i)?.missing ?? 0)),
  );
export const targets = (o: Order) =>
  o.task.permission?.quantities ?? remaining(o);
export const completed = (o: Order) =>
  !!o.task.prior || (o.lines.length > 0 && remaining(o).every((n) => n === 0));
export const needsOwner = (o: Order) =>
  o.task.review && !o.task.pending && !completed(o) && !o.changed;
export const checkable = (o: Order) =>
  !o.changed &&
  !o.task.pending &&
  !completed(o) &&
  (!o.task.review ||
    !!o.task.permission ||
    (!o.task.issues.length && o.task.permission !== null));
export const canPack = (o: Order) =>
  checkable(o) &&
  (!o.task.review || !!o.task.permission) &&
  targets(o).some((n) => n > 0) &&
  targets(o).every((n, i) => n === 0 || o.task.ticks[i]);
export const summary = (o: Order, amounts: number[]) =>
  amounts
    .map((n, i) => (n ? `${fa(n)} ${o.lines[i].unit} ${o.lines[i].name}` : ""))
    .filter(Boolean)
    .join("، ");

export function status(o: Order) {
  if (o.changed) return "نیاز به بررسی فاکتور";
  if (o.task.prior) return "ارسال پیش از ثبت در دفتر";
  if (completed(o)) return "ارسال شد";
  if (o.task.pending)
    return o.task.pending.boxes.some((b) => b.handedAt)
      ? "در حال تحویل"
      : phase(o.task.pending);
  if (o.task.permission) return "تأیید مدیر";
  if (o.task.permission === null) return "دستور توقف";
  if (o.task.sent.length) return "مانده دارد";
  if (o.task.review) return "منتظر مدیر";
  return canPack(o)
    ? "اقلام کامل"
    : o.task.started
      ? "در حال آماده‌سازی"
      : "جدید";
}

// Only these ordered variables go to the provider. No staff notes, shortages,
// financial data or phone numbers are included in the proposed pattern.
export const templates: Record<NoticeKind, string> = {
  preparing:
    "سفارش شماره {0} شما در امیدمد در حال آماده‌سازی است.\nomidmed.com",
  shipped:
    "سفارش شماره {0} شما در {1} کارتن تحویل پست شد.\nامیدمد\nomidmed.com",
  partial:
    "بخشی از سفارش شماره {0} شما در {1} کارتن تحویل پست شد. باقی سفارش در حال پیگیری است.\nامیدمد\nomidmed.com",
  remainder:
    "باقی سفارش شماره {0} شما در {1} کارتن تحویل پست شد.\nامیدمد\nomidmed.com",
};
export function message(n: Notice, no: string) {
  const args = [digits(no)];
  if (n.kind !== "preparing") args.push(fa(n.count));
  return {
    args,
    text: templates[n.kind].replace(/\{(\d)\}/g, (_, i) => args[Number(i)]),
  };
}
function requireThat(
  condition: unknown,
  text = "این مرحله مجاز نیست. فاکتور را دوباره بررسی کنید.",
): asserts condition {
  if (!condition) throw new Error(text);
}

export function advance(
  o: Order,
  cmd: Command,
  role: Role,
  at: string,
  requestId: string,
): Order {
  requireThat(!o.changed && o.lines.length);
  if (cmd.type === "prior") {
    requireThat(
      role === "owner" &&
        typeof cmd.archived === "boolean" &&
        cmd.archived !== !!o.task.prior &&
        !o.task.started &&
        !o.task.review &&
        !o.task.pending &&
        !o.task.sent.length &&
        !o.task.issues.length,
    );
    const task = structuredClone(o.task);
    task.prior = cmd.archived;
    task.log.unshift({
      at,
      role,
      text: cmd.archived
        ? "پیش از شروع کارگاه ارسال شده بود."
        : "به صف کارگاه برگشت.",
    });
    return { ...o, task, revision: o.revision + 1 };
  }
  requireThat(!completed(o));
  const task = structuredClone(o.task);
  const next = { ...o, task, revision: o.revision + 1 };
  const log = (text: string) => task.log.unshift({ at, text, role });
  const notify = (kind: NoticeKind, count: number) => {
    task.notices.push({ id: requestId, kind, at, count, status: "preview" });
  };
  const changeIssue = () => {
    if (task.permission) log("نظر قبلی با تغییر کسری لغو شد.");
    if (task.permission !== null) delete task.permission;
    task.review = true;
    // Keep ticks for unchanged quantities across a shortage and approval.
    task.ticks = task.ticks.map(
      (v, i) =>
        !!v &&
        targets(o)[i] === remaining(o)[i] &&
        !task.issues.some((x) => x.row === i || x.row === -1),
    );
  };
  const start = () => {
    if (task.started) return;
    task.started = true;
    notify("preparing", 0);
    log("آماده‌سازی شروع شد.");
  };
  requireThat(
    role === "owner" ||
      (role === "send"
        ? cmd.type === "handover"
        : role === "work" &&
          ["tick", "short", "resolve", "pack", "reopen"].includes(cmd.type)),
  );
  requireThat(
    !task.pending ||
      cmd.type === "handover" ||
      cmd.type === "reopen" ||
      cmd.type === "tapin",
  );
  switch (cmd.type) {
    case "tick": {
      const { row, checked } = cmd;
      requireThat(
        checkable(o) &&
          Number.isInteger(row) &&
          targets(o)[row] > 0 &&
          typeof checked === "boolean",
      );
      requireThat(!!task.ticks[row] !== checked, "این ردیف قبلاً ثبت شده است.");
      task.ticks[row] = checked;
      if (checked) start();
      break;
    }
    case "short": {
      const { row, missing, note: text } = cmd.issue;
      requireThat(
        Number.isInteger(row) &&
          note(text) &&
          (row === -1
            ? missing === 0 && text.trim()
            : missing > 0 &&
              missing <= remaining(o)[row] &&
              quantityOK(o.lines[row], missing)),
        "تعداد کسری باید بین صفر و ماندهٔ همان کالا باشد. برای نقص دیگر توضیح بنویسید.",
      );
      task.issues = task.issues.filter((i) => i.row !== row);
      task.issues.push({ row, missing, note: text.trim() });
      log(
        (row === -1
          ? "نقص دیگر"
          : `کسری ${fa(missing)} ${o.lines[row].unit} ${o.lines[row].name}`) +
          (text ? " • " + text : ""),
      );
      changeIssue();
      break;
    }
    case "resolve": {
      const item = task.issues.find((i) => i.row === cmd.row);
      requireThat(item);
      task.issues = task.issues.filter((i) => i !== item);
      log("رفع نقص • " + (o.lines[item.row]?.name ?? item.note));
      changeIssue();
      break;
    }
    case "decide": {
      requireThat(role === "owner" && needsOwner(o));
      const p = cmd.plan;
      if (p !== null) {
        const q = p.quantities,
          limit = available(o),
          left = remaining(o);
        requireThat(
          Array.isArray(q) &&
            q.length === limit.length &&
            note(p.note) &&
            limit.every((n, i) => quantityOK(o.lines[i], q[i]) && q[i] <= n) &&
            q.some((n) => n > 0),
          "تعدادهای مجاز این نوبت را بررسی کنید.",
        );
        requireThat(
          !task.issues.length || q.some((n, i) => n < left[i]),
          "برای ارسال همهٔ کالاها ابتدا نقص را رفع کنید.",
        );
        task.permission = { quantities: [...q], note: p.note };
        log(
          "اجازهٔ این نوبت • " + summary(o, q) + (p.note ? " • " + p.note : ""),
        );
      } else {
        task.permission = null;
        log("مدیر خواست فعلاً صبر کنید.");
      }
      task.ticks = task.ticks.map(
        (v, i) => !!v && targets(o)[i] === targets(next)[i],
      );
      break;
    }
    case "pack": {
      requireThat(canPack(o), "اول اقلام همین نوبت را تیک بزنید.");
      requireThat(
        Array.isArray(cmd.boxes) &&
          cmd.boxes.length > 0 &&
          cmd.boxes.length <= 50,
      );
      const boxes = cmd.boxes.map(({ grams, size }) => {
        requireThat(
          Number.isInteger(grams) &&
            grams >= 50 &&
            grams <= 30000 &&
            Number.isInteger(size) &&
            size >= 1 &&
            size <= 9,
          "وزن یا سایز کارتن درست نیست.",
        );
        return { grams, size };
      });
      task.pending = { boxes, quantities: targets(o) };
      log(fa(boxes.length) + " کارتن آماده شد • " + summary(o, targets(o)));
      break;
    }
    case "tapin": {
      const b = task.pending;
      requireThat(role === "owner" && b && b.tapin);
      const old = b.tapin;
      requireThat(
        !old.startedAt || Date.parse(at) - Date.parse(old.startedAt) > 90000,
      );
      requireThat(cmd.sync === undefined || typeof cmd.sync === "boolean");
      if (cmd.sync) requireThat(!cmd.draft && old.parcels.some((p) => p.id));
      else
        requireThat(
          old.parcels.some((p) => !p.id) && !b.boxes.some((x) => x.handedAt),
        );
      b.tapin = queueDispatch(b, requestId, at);
      log(
        cmd.sync
          ? "درخواست استعلام از تاپین"
          : "درخواست ثبت تحت بررسی در تاپین",
      );
      break;
    }
    case "reopen": {
      requireThat(task.pending && canReopen(task.pending));
      delete task.pending;
      log("برای اصلاح کارتن به کارگاه برگشت.");
      break;
    }
    case "handover": {
      const b = task.pending;
      requireThat(b && Number.isInteger(cmd.index));
      if (cmd.manual === true) {
        requireThat(
          role === "owner" &&
            !!b.tapin &&
            !b.tapin.attempted &&
            !b.tapin.startedAt &&
            b.tapin.parcels.every((p) => p.stage === "setup" && !p.id) &&
            !!b.boxes[cmd.index] &&
            !b.boxes[cmd.index].handedAt,
        );
        log("ثبت دستی تحویل، بدون ثبت در تاپین");
      } else requireThat(canHand(b, cmd.index));
      b.boxes[cmd.index].handedAt = at;
      log("تحویل کارتن " + fa(cmd.index + 1) + " به پست");
      if (b.boxes.every((x) => x.handedAt)) {
        task.sent.push(b);
        delete task.pending;
        delete task.permission;
        task.ticks = [];
        task.review = !completed(next);
        notify(
          task.review
            ? "partial"
            : task.sent.length === 1
              ? "shipped"
              : "remainder",
          b.boxes.length,
        );
        log(
          task.review
            ? "ماندهٔ باز • " + summary(next, remaining(next))
            : "همهٔ اقلام ارسال شد.",
        );
      }
      break;
    }
    default:
      throw new Error("عملیات نامعتبر است.");
  }
  return next;
}
