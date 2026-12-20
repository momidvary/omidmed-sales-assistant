"use client";
import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  advance,
  canPack,
  checkable,
  completed,
  digits,
  fa,
  latin,
  message,
  needsOwner,
  remaining,
  status,
  summary,
  targets,
  type Order,
  type Role,
  type Command,
  type Item,
} from "@/lib/workshop/flow";
import {
  defects,
  shippingAddress,
  canReopen,
  canHand,
  labels,
  queueDispatch,
} from "@/lib/workshop/dispatch";
import { TapinForm, type LoadDraft } from "./tapin-form";
import { smsLabels, startStatus } from "@/lib/workshop/notifications";
import { amount, Cartons, Decide, Missing, Sheet } from "./forms";
import "./workshop.css";

type Props = {
  initial: Order[];
  connected?: boolean;
  smsActive?: boolean;
  loadDraft?: LoadDraft;
  role: Role;
  home?: ReactNode;
  record?: (
    id: string,
    revision: number,
    signature: string,
    cmd: Command,
  ) => Promise<{ error?: string; order?: Order }>;
  reload?: () => Promise<{
    orders: Order[];
    role: Role;
    connected: boolean;
    smsActive: boolean;
  } | null>;
};
type Dialog =
  | "prior"
  | "list"
  | "issues"
  | "tapin"
  | "short"
  | "pack"
  | "decide"
  | "send"
  | "history"
  | "totals"
  | "reset"
  | "messages"
  | "resolve"
  | "hold"
  | "reopen";
const iconPath = {
  menu: "M9 5h12M9 12h12M9 19h12M3 5h1M3 12h1M3 19h1",
  place:
    "M12 22S4 14 4 9a8 8 0 1 1 16 0c0 5-8 13-8 13ZM9 9a3 3 0 1 0 6 0 3 3 0 0 0-6 0",
  box: "M3 7l9-5 9 5-9 5z M3 7v10l9 5 9-5V7M12 12v10M7 5l9 5v4",
  tick: "M4 13l5 5L20 6",
  more: "M6 9l6 6 6-6",
  warning: "M12 3 2 21H22Z M12 9v5M12 17v.2",
  message: "M3 4h18v13H9l-6 4ZM7 9h10M7 13h7",
  refresh: "M3 5v6h6M4 10a8 8 0 1 1 1 7",
  back: "M6 12h13M13 6l6 6-6 6",
};
function Icon({ name }: { name: keyof typeof iconPath }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24">
      <path d={iconPath[name]} />
    </svg>
  );
}
function Pic({ line }: { line: Item }) {
  const k = line.name;
  return (
    <svg viewBox="0 0 48 48" className="wk-pic" aria-hidden="true">
      {k.includes("پد") ? (
        <g fill="#c6e7dc" stroke="#226b5c">
          <rect
            x="14"
            y="6"
            rx="6"
            width="25"
            height="31"
            transform="rotate(12 26 21)"
          />
          <g transform="rotate(-10 16 26)">
            <rect x="7" y="12" rx="5" width="26" height="30" fill="#f3fffb" />
            <rect
              x="11"
              y="16"
              rx="3"
              width="18"
              height="22"
              strokeDasharray="2 3"
            />
          </g>
        </g>
      ) : /ملحف|روبالش/.test(k) ? (
        <g stroke="#416c96">
          <path d="M5 22l13-10 24 7v14L28 42 5 35Z" fill="#c8dff8" />
          <path d="M5 22l23 7 14-10M28 29v13M6 29l22 7 14-10" fill="none" />
          <path d="M5 15 19 6l23 6v7l-14 9-23-6Z" fill="#eef7ff" />
          <path d="m6 15 22 7 14-10M28 22v6" />
        </g>
      ) : /کیف|کيف/.test(k) ? (
        <g stroke="#8f5c24" fill="#f7dbab">
          <path d="M9 8h29l3 34H6Z" />
          <rect x="17" y="12" width="13" height="5" rx="2.5" fill="#fff" />
          <path d="M11 37h25M14 37 10 41m22-4 5 4" fill="none" />
        </g>
      ) : (
        <g stroke="#466d77" fill="#e1f1f3">
          <path d="M5 15 24 5l19 10v19L24 44 5 34zM5 15l19 10 19-10M24 25v19M15 10l19 10v7" />
        </g>
      )}
    </svg>
  );
}
function when(s: string) {
  return new Date(s).toLocaleString("fa-IR", {
    timeZone: "Asia/Tehran",
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
}
function queue(orders: Order[], mode: Role) {
  const open = orders.filter((o) => !completed(o));
  if (mode === "send") return open.filter((o) => o.task.pending);
  if (mode === "owner")
    return open.filter(
      (o) => (needsOwner(o) && !o.task.permission) || o.changed,
    );
  return open.filter((o) => checkable(o));
}
function change(list: Order[], order: Order) {
  return list.map((o) => (o.id === order.id ? order : o));
}
const alerts = new Set(["noMobile", "failed", "unknown", "setup", "credit"]);
function full(o: Order) {
  return (
    <details className="wk-full">
      <summary>فاکتور کامل و قیمت‌ها</summary>
      <div>
        <h3>
          فاکتور {digits(o.no)} • {o.customer}
        </h3>
        {[...o.lines, ...o.charges].map((l, i) => (
          <div className="wk-money" key={i}>
            <span>
              {l.name}
              <small>
                {amount(l)} × {fa(l.price)}
              </small>
            </span>
            <b>{fa(l.lineTotal ?? Math.round(l.qty * l.price))}</b>
          </div>
        ))}
        {!!o.discount && (
          <div className="wk-money">
            <span>تخفیف فاکتور</span>
            <b>{fa(o.discount)} تومان</b>
          </div>
        )}
        <div className="wk-row">
          <b>جمع فاکتور</b>
          <b>{fa(o.total)} تومان</b>
        </div>
        <button className="wk-outline" onClick={() => window.print()}>
          چاپ فاکتور
        </button>
      </div>
    </details>
  );
}
export default function Workshop({
  initial,
  role,
  record,
  reload,
  home,
  connected,
  smsActive,
  loadDraft,
}: Props) {
  const demo = !record;
  const [orders, setOrders] = useState(initial);
  const [mode, setMode] = useState<Role>(
    role === "owner" && !demo ? "owner" : role === "send" ? "send" : "work",
  );
  const [selected, select] = useState<string | undefined>(
    () => queue(initial, mode)[0]?.id ?? initial[0]?.id,
  );
  const [dialog, open] = useState<Dialog | null>(null);
  const [row, setRow] = useState<number | undefined>();
  const [filter, search] = useState("");
  const [archive, showArchive] = useState(false);
  const [busy, saving] = useState(false);
  const [error, setError] = useState("");
  const [notice, toast] = useState("");
  const current = useRef(initial);
  const chain = useRef(Promise.resolve());
  const jobs = useRef(0);
  const epoch = useRef(0);
  const previous = useRef(0);
  const modal = useRef(false);
  const o = orders.find((item) => item.id === selected) ?? orders[0];
  function show(d: Dialog | null, index?: number) {
    modal.current = !!d;
    open(d);
    setRow(index);
    search("");
    showArchive(false);
  }
  function pick(id?: string, m: Role = mode) {
    select(id);
    setMode(m);
    show(null);
    toast("");
    window.scrollTo(0, 0);
  }
  function switchMode(m: Role) {
    const list = queue(orders, m);
    const target = o && list.includes(o) ? o : (list[0] ?? o);
    pick(target?.id, m);
  }
  function replace(all: Order[]) {
    current.current = all;
    setOrders(all);
  }
  async function refresh() {
    if (!reload || jobs.current || modal.current) return;
    const stamp = ++epoch.current;
    try {
      const fresh = await reload();
      if (stamp !== epoch.current || modal.current || jobs.current) return;
      if (
        !fresh ||
        fresh.role !== role ||
        fresh.connected !== connected ||
        fresh.smsActive !== smsActive
      ) {
        window.location.reload();
        return;
      }
      replace(fresh.orders);
      setError("");
    } catch {
      if (stamp === epoch.current) setError("ارتباط قطع شد. دوباره تلاش کنید.");
    }
  }
  const loadingTapin = orders.some((x) => x.task.pending?.tapin?.startedAt);
  useEffect(() => {
    if (!reload) return;
    const handle = () => {
      if (!document.hidden) void refresh();
    };
    const timer = window.setInterval(handle, loadingTapin ? 4000 : 20000);
    document.addEventListener("visibilitychange", handle);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", handle);
    };
    // The poll only reads stable actions and refs, never a captured order.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reload, role, loadingTapin, connected, smsActive]);
  useEffect(() => {
    if (!notice) return;
    const t = window.setTimeout(() => toast(""), 2600);
    return () => window.clearTimeout(t);
  }, [notice]);
  function act(cmd: Command) {
    if (!o || error) return;
    const src = current.current.find((x) => x.id === o.id);
    if (!src) return;
    const now = new Date().toISOString();
    try {
      const next = advance(src, cmd, role, now, "demo-" + (src.revision + 1));
      const last = next.task.notices[src.task.notices.length];
      if (last?.kind === "preparing")
        last.status = startStatus(o.registered) ?? "preview";
      const tick = cmd.type === "tick";
      const feedback = tick
        ? ""
        : cmd.type === "short"
          ? "در نقص‌ها ثبت شد"
          : cmd.type === "pack"
            ? "کارتن‌ها ثبت شدند و به بخش ارسال رفتند"
            : cmd.type === "handover" && completed(next)
              ? "ارسال کامل شد"
              : "ثبت شد";
      show(null);
      if (!record) {
        const batch = next.task.pending;
        if (batch && (cmd.type === "pack" || cmd.type === "tapin")) {
          const sample = queueDispatch(batch, "demo", now);
          delete sample.startedAt;
          const incomplete =
            cmd.type === "pack" && (!address || batch.boxes.length > 1);
          sample.parcels = batch.boxes.map((_, i) =>
            incomplete
              ? {
                  stage: "missing",
                  reason: !address
                    ? "نشانی گیرنده کامل نیست."
                    : "ارزش هر کارتن باید مشخص شود.",
                }
              : {
                  stage:
                    cmd.type === "tapin" && cmd.sync ? "approved" : "review",
                  id: "demo-" + i,
                  number: 1050 + i,
                },
          );
          batch.tapin = sample;
        }
        replace(change(current.current, next));
        toast(feedback);
        return;
      }
      // Rapid taps are painted immediately but written in order. Never replay a
      // failed write or silently merge two phones' conflicting packing plans.
      ++epoch.current;
      const generation = previous.current;
      jobs.current++;
      saving(true);
      if (tick) replace(change(current.current, next));
      chain.current = chain.current
        .then(async () => {
          if (previous.current !== generation) return;
          const result = await record(src.id, src.revision, src.signature, cmd);
          if (!result.order) throw new Error();
          const latest = current.current.find((x) => x.id === src.id);
          if (latest && latest.revision <= result.order.revision)
            replace(change(current.current, result.order));
          if (feedback) toast(feedback);
        })
        .catch(() => {
          previous.current++;
          show(null);
          setError("ثبت تأیید نشد. برای دیدن آخرین وضعیت، تازه کنید.");
        })
        .finally(() => {
          jobs.current--;
          if (!jobs.current) saving(false);
        });
    } catch (err) {
      show(null);
      toast(err instanceof Error ? err.message : "لطفاً دوباره بررسی کنید.");
    }
  }
  const admin = role === "owner";
  const issues = defects(orders);
  const address = o && shippingAddress(o.address, o.city);
  const review = queue(orders, "owner");
  const send = queue(orders, "send");
  const work = queue(orders, "work");
  const pending = orders.filter((x) => !completed(x));
  const reports = orders
    .flatMap((order) => order.task.notices.map((n) => ({ order, n })))
    .sort((a, b) => b.n.at.localeCompare(a.n.at));
  const problems = reports.filter((x) => alerts.has(x.n.status)).length;
  const totals: Record<string, { line: Item; num: number }> =
    Object.create(null);
  for (const inv of pending)
    for (const issue of inv.task.issues) {
      const line = inv.lines[issue.row];
      if (!line) continue;
      const key = line.sku + "|" + line.name + "|" + line.unit;
      (totals[key] ??= { line, num: 0 }).num += issue.missing;
    }
  const list = orders.filter(
    (x) =>
      completed(x) === archive &&
      latin(x.no + " " + x.customer).includes(latin(filter)),
  );
  const numbers = (ord: Order) =>
    targets(ord)
      .map((n, i) => (n > 0 ? i : -1))
      .filter((i) => i >= 0);
  const title = (ord: Order) => (
    <span>
      فاکتور {digits(ord.no)}
      <small>{ord.customer}</small>
    </span>
  );
  function option(inv: Order) {
    return (
      <button key={inv.id} className="wk-pick" onClick={() => pick(inv.id)}>
        {title(inv)}
        <span className="wk-state">
          {mode === "work" && inv.task.pending ? "بسته‌بندی شد" : status(inv)}
        </span>
      </button>
    );
  }
  const ids = o ? numbers(o) : [],
    done = ids.filter((i) => o.task.ticks[i]).length;
  const pack = o?.task.pending;
  const available = !!o && checkable(o);
  const block = busy || !!error;
  const controls = o && !o.changed && !completed(o) && !pack;
  const canCheck = controls && available && mode === "work";
  const affected = controls && needsOwner(o);
  const another = work.find((x) => x.id !== o?.id);
  const delivery = pack?.tapin;
  const manual =
    admin &&
    !demo &&
    !!delivery &&
    !delivery.attempted &&
    !delivery.startedAt &&
    delivery.parcels.every((p) => p.stage === "setup" && !p.id) &&
    (!connected || pack?.boxes.some((b) => !!b.handedAt));
  const waiting = !!delivery?.startedAt;
  const readyToSync = delivery?.parcels.some((p) => !!p.id);
  const nowBox = row === undefined ? null : pack?.boxes[row];
  const dialogTitle = {
    prior: o?.task.prior ? "برگشت به صف کارگاه" : "ثبت ارسال قبلی",
    list: "فاکتورها",
    issues: "نقص‌های باز",
    tapin: "ثبت تحت بررسی تاپین",
    short: "کسری دارم",
    decide: "تصمیم مدیر",
    pack: "وزن و کارتن",
    send: "تحویل به پست",
    history: "سابقهٔ فاکتور",
    totals: "کسری کارگاه",
    reset: "شروع دوباره",
    messages: "پیامک‌های سفارش",
    resolve: "رفع نقص",
    hold: "توقف سفارش",
    reopen: "اصلاح بسته‌بندی",
  };
  return (
    <main className="wk" dir="rtl">
      <div className="wk-top">
        <div>
          <b>امیدمد</b>
          <span>{role === "work" ? "دفتر کارگاه" : "دفتر فاکتور فروش"}</span>
          {demo ? (
            <button onClick={() => show("reset")} aria-label="بازنشانی نمونه">
              <Icon name="refresh" /> نمونه
            </button>
          ) : role !== "work" ? (
            home
          ) : (
            <>
              <button aria-label="تازه‌سازی" onClick={refresh}>
                <Icon name="refresh" />
              </button>
              <form action="/auth/signout" method="post">
                <button disabled={busy}>خروج</button>
              </form>
            </>
          )}
        </div>
      </div>
      <div className="wk-shell">
        {admin && (
          <nav aria-label="نمای دفتر">
            {(
              [
                ["work", "کارگاه"],
                ["owner", "مدیر"],
                ["send", "تاپین و ارسال"],
              ] as const
            ).map(([m, t]) => (
              <button
                key={m}
                aria-pressed={mode === m}
                disabled={busy}
                onClick={() => switchMode(m)}
              >
                {t}
                {m === "work" && work.length > 0 && <b>{fa(work.length)}</b>}
                {m === "owner" && review.length > 0 && (
                  <b>{fa(review.length)}</b>
                )}
                {m === "send" && send.length > 0 && <b>{fa(send.length)}</b>}
              </button>
            ))}
          </nav>
        )}
        {!demo && admin && mode !== "work" && (
          <p className="wk-info">
            تاپین {connected ? "تنظیم شده" : "خاموش"} · پیامک کارگاه{" "}
            {smsActive ? "فعال" : "خاموش"}
          </p>
        )}
        {error && (
          <button className="wk-error" onClick={refresh}>
            {error} <Icon name="refresh" />
          </button>
        )}
        {mode === "owner" && (
          <div className="wk-tiles">
            <button onClick={() => show("totals")}>
              <Icon name="warning" /> کسری‌ها
            </button>
            <button onClick={() => show("messages")}>
              <Icon name="message" /> پیامک‌ها{" "}
              {problems > 0 && <b>{fa(problems)} خطا</b>}
            </button>
          </div>
        )}
        {mode !== "work" && (
          <section className="wk-card wk-queue">
            <h3>
              {mode === "owner" ? "نیاز به تصمیم مدیر" : "تاپین و تحویل به پست"}
            </h3>
            {(mode === "owner" ? review : send).map(option)}
            {(mode === "owner" ? review : send).length === 0 && (
              <p>فهرست خالی است.</p>
            )}
          </section>
        )}
        {mode === "work" && (
          <button
            className="wk-issues"
            disabled={busy}
            onClick={() => show("issues")}
            data-empty={!issues.length}
          >
            <Icon name="warning" />
            <strong>نقص‌ها</strong>
            <b>{fa(issues.length)}</b>
            <span>{issues.length ? "دیدن و تکمیل ‹" : "مورد باز ندارید"}</span>
          </button>
        )}
        <div className="wk-toolbar">
          <button disabled={busy} onClick={() => show("list")}>
            <Icon name="menu" />
            فاکتورها ({fa(pending.length)})
          </button>
          <span role="status">
            {busy
              ? "در حال ثبت…"
              : error
                ? "ثبت تأیید نشد"
                : demo
                  ? "آزمایشی"
                  : o && o.revision > 0
                    ? "✓ ثبت شده"
                    : ""}
          </span>
        </div>
        {o ? (
          <section key={o.id} className="wk-card wk-order">
            <div className="wk-row wk-title">
              <div>
                <h1>فاکتور {digits(o.no)}</h1>
                <p>{o.customer}</p>
              </div>
              <div>
                <span className="wk-state">
                  {mode === "work" && pack ? "بسته‌بندی شد" : status(o)}
                </span>
                <small>
                  {new Date(o.date + "T12:00:00Z").toLocaleDateString("fa-IR")}
                </small>
              </div>
            </div>
            <div className="wk-address">
              <Icon name="place" />
              <div>
                {address ? (
                  <>
                    <small>نشانی ثبت‌شده در هلو</small>
                    <span>{address}</span>
                  </>
                ) : (
                  <span className="wk-missing">
                    {o.city ? o.city + " • " : ""}نشانی کامل ثبت نشده
                  </span>
                )}
              </div>
            </div>
            {o.changed ? (
              <p className="wk-gold">
                اقلام هلو تغییر کرده‌اند. تا بررسی مدیر، بسته‌بندی این فاکتور
                متوقف است.
              </p>
            ) : (
              <>
                {o.task.sent.length > 0 && !completed(o) && (
                  <p className="wk-gold">
                    ماندهٔ سفارش • {summary(o, remaining(o))}
                  </p>
                )}
                {o.task.issues.map((s) => (
                  <div key={s.row} className="wk-gold">
                    <b>
                      {s.row < 0
                        ? "نقص دیگر"
                        : amount(o.lines[s.row], s.missing) +
                          " " +
                          o.lines[s.row].name +
                          " کم است"}
                    </b>
                    {s.note && <p>{s.note}</p>}
                    {controls && mode === "work" && (
                      <div className="wk-row">
                        <button
                          disabled={block}
                          onClick={() => show("short", s.row)}
                        >
                          اصلاح
                        </button>
                        <button
                          disabled={block}
                          onClick={() => show("resolve", s.row)}
                        >
                          رفع شد
                        </button>
                      </div>
                    )}
                  </div>
                ))}
                {affected && o.task.permission === null && (
                  <p className="wk-gold">مدیر خواسته فعلاً صبر کنید.</p>
                )}
                {affected && o.task.permission && (
                  <p className="wk-info">
                    مدیر این نوبت را تأیید کرد.{" "}
                    {mode === "owner"
                      ? summary(o, targets(o))
                      : "فقط تعدادهای زیر را بردارید."}{" "}
                    {o.task.permission.note}
                  </p>
                )}
                {canCheck && (
                  <>
                    <div className="wk-progress">
                      <span>
                        {done === ids.length
                          ? "همهٔ اقلام آماده‌اند"
                          : "هر قلم آماده شد، تیک بزنید"}
                      </span>
                      <b>
                        {fa(done)} از {fa(ids.length)}
                      </b>
                    </div>
                    <progress value={done} max={ids.length} />
                    <div className="wk-lines">
                      {ids.map((i) => {
                        const line = o.lines[i],
                          checked = !!o.task.ticks[i];
                        return (
                          <button
                            key={i}
                            className="wk-line"
                            aria-pressed={checked}
                            disabled={!!error}
                            onClick={() =>
                              act({ type: "tick", row: i, checked: !checked })
                            }
                          >
                            <Pic line={line} />
                            <span className="wk-name">{line.name}</span>
                            <strong>
                              {fa(targets(o)[i])}
                              <small>{line.unit}</small>
                            </strong>
                            <span className="wk-checkbox">
                              {checked && <Icon name="tick" />}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </>
                )}
                {controls && mode === "work" && (
                  <>
                    {canCheck && (
                      <button
                        className="wk-main"
                        onClick={() => show("pack")}
                        disabled={!canPack(o) || block}
                      >
                        <Icon name="box" />
                        وزن و کارتن
                      </button>
                    )}
                    {affected && o.task.permission === undefined && (
                      <p className="wk-info">
                        {canCheck
                          ? "نقص رفع شد. اقلام را تیک بزنید. ارسال منتظر تأیید مدیر است."
                          : "منتظر تصمیم مدیر باشید."}
                      </p>
                    )}
                    <button
                      className="wk-less"
                      disabled={block}
                      onClick={() => show("short")}
                    >
                      <Icon name="warning" />
                      {o.task.issues.length ? "ثبت کسری دیگر" : "کسری دارم"}
                    </button>
                  </>
                )}
                {affected && mode === "owner" && (
                  <>
                    <button
                      className="wk-main"
                      disabled={block}
                      onClick={() => show("decide")}
                    >
                      تعیین تعداد مجاز
                    </button>
                    <button
                      className="wk-outline"
                      disabled={block}
                      onClick={() => show("hold")}
                    >
                      فعلاً صبر کنید
                    </button>
                  </>
                )}
                {pack && (
                  <>
                    <p className="wk-info">
                      {fa(pack.boxes.length)} کارتن •{" "}
                      {summary(o, pack.quantities)}
                    </p>
                    {pack.boxes.map((b, i) => (
                      <div className="wk-parcel" key={i}>
                        <b>
                          کارتن {fa(i + 1)} • سایز {fa(b.size)} • {fa(b.grams)}{" "}
                          گرم
                        </b>
                        {mode === "send" && delivery && (
                          <span
                            className="wk-status"
                            data-error={[
                              "setup",
                              "missing",
                              "check",
                              "unknown",
                            ].includes(delivery.parcels[i].stage)}
                          >
                            {labels[delivery.parcels[i].stage]}
                            {delivery.parcels[i].number && (
                              <>
                                {" "}
                                • {demo ? "نمونه " : "شماره "}
                                {digits(String(delivery.parcels[i].number))}
                              </>
                            )}
                            {delivery.parcels[i].reason && (
                              <small>{delivery.parcels[i].reason}</small>
                            )}
                          </span>
                        )}
                        {b.handedAt ? (
                          <small>تحویل پست • {when(b.handedAt)}</small>
                        ) : (
                          mode === "send" &&
                          (canHand(pack, i) || manual) && (
                            <button
                              className="wk-outline"
                              disabled={block}
                              onClick={() => show("send", i)}
                            >
                              {manual ? "ثبت دستی تحویل" : "تحویل"} کارتن{" "}
                              {fa(i + 1)} به پست
                            </button>
                          )
                        )}
                      </div>
                    ))}
                    {mode === "work" && (
                      <p className="wk-info">
                        وزن و سایز ثبت شد. ادامهٔ کار با مسئول ارسال است.
                      </p>
                    )}
                    {mode === "send" && delivery && (
                      <div className="wk-tapin-note">
                        {delivery.parcels.some((p) => p.stage === "review") && (
                          <p>
                            تأیید نهایی با شما در پنل تاپین است. بعد از تأیید،
                            وضعیت را بگیرید.
                          </p>
                        )}
                        {demo && (
                          <p>
                            این تمرین به تاپین متصل نیست. هیچ مرسوله‌ای ثبت
                            نمی‌شود.
                          </p>
                        )}
                        {admin &&
                          (demo || connected) &&
                          !waiting &&
                          readyToSync && (
                            <button
                              className="wk-outline"
                              disabled={block}
                              onClick={() => act({ type: "tapin", sync: true })}
                            >
                              {demo
                                ? "شبیه‌سازی تأیید در پنل تاپین"
                                : "استعلام وضعیت از تاپین"}
                            </button>
                          )}
                        {admin &&
                          (connected || demo) &&
                          loadDraft &&
                          !waiting &&
                          !pack.boxes.some((b) => b.handedAt) &&
                          delivery.parcels.some((p) => !p.id) && (
                            <button
                              className="wk-outline"
                              disabled={block}
                              onClick={() => show("tapin")}
                            >
                              {demo
                                ? "تمرین تکمیل مشخصات"
                                : "تکمیل و ثبت در تاپین"}
                            </button>
                          )}
                        {!demo && !connected && (
                          <p className="wk-gold">
                            اتصال تاپین فعال نشده است. ثبت خودکار انجام نمی‌شود.
                          </p>
                        )}
                        {waiting && <p>در حال ارتباط با تاپین…</p>}
                      </div>
                    )}
                    {mode === "work" && canReopen(pack) && (
                      <button
                        className="wk-less"
                        disabled={block}
                        onClick={() => show("reopen")}
                      >
                        اصلاح بسته‌بندی
                      </button>
                    )}
                  </>
                )}
                {completed(o) && (
                  <p className="wk-info">
                    {o.task.prior
                      ? "طبق اعلام مدیر این فاکتور قبلاً ارسال شده است."
                      : "همهٔ کارتن‌ها تحویل پست شدند."}
                  </p>
                )}
                {admin &&
                  mode === "owner" &&
                  !o.task.started &&
                  !o.task.review &&
                  !pack &&
                  !o.task.sent.length && (
                    <button
                      className="wk-outline"
                      disabled={block}
                      onClick={() => show("prior")}
                    >
                      {o.task.prior
                        ? "برگشت به صف کارگاه"
                        : "این فاکتور قبلاً ارسال شده"}
                    </button>
                  )}
                {mode === "work" &&
                  another &&
                  (!canCheck ||
                    !!pack ||
                    (affected &&
                      !o.task.permission &&
                      done === ids.length)) && (
                    <button
                      className="wk-main"
                      disabled={block}
                      onClick={() => pick(another.id)}
                    >
                      فاکتور بعدی • {digits(another.no)}
                    </button>
                  )}
              </>
            )}
            {full(o)}
            <button className="wk-history" onClick={() => show("history")}>
              سابقهٔ فاکتور <Icon name="more" />
            </button>
          </section>
        ) : (
          <p>فاکتور تازه‌ای برای کارگاه وجود ندارد.</p>
        )}

        {demo && (
          <p className="wk-demo">
            تمرین با فاکتور نمونه • بدون ثبت در تاپین یا پیامک
            <br />
            با بارگذاری دوباره، تمرین از اول شروع می‌شود.
          </p>
        )}
      </div>

      {dialog && (
        <Sheet title={dialogTitle[dialog]} close={() => show(null)}>
          {dialog === "tapin" && admin && loadDraft && o && (
            <TapinForm o={o} load={loadDraft} act={act} demo={demo} />
          )}
          {dialog === "issues" && (
            <>
              {issues.length === 0 ? (
                <p>هیچ فاکتوری نقص باز ندارد.</p>
              ) : (
                <p>
                  قدیمی‌ترین فاکتور بالا است. برای رفع نقص، فاکتور را بزنید.
                </p>
              )}
              {issues.map((inv) => (
                <button
                  key={inv.id}
                  className="wk-defect"
                  onClick={() => pick(inv.id)}
                >
                  <div>
                    {title(inv)}
                    <small>
                      {new Date(inv.date + "T12:00:00Z").toLocaleDateString(
                        "fa-IR",
                      )}
                    </small>
                  </div>
                  {inv.changed ? (
                    <span>اقلام هلو تغییر کرده‌اند. نیاز به بررسی</span>
                  ) : (
                    inv.task.issues.map((s) => (
                      <span key={s.row}>
                        {s.row === -1
                          ? s.note
                          : amount(inv.lines[s.row], s.missing) +
                            " " +
                            inv.lines[s.row].name +
                            " کم است"}
                      </span>
                    ))
                  )}
                  <small>{status(inv)} ‹</small>
                </button>
              ))}
            </>
          )}
          {dialog === "list" && (
            <>
              <input
                value={filter}
                onChange={(e) => search(e.target.value)}
                placeholder="شماره فاکتور یا نام مشتری"
                type="search"
              />
              <div className="wk-switch">
                <button
                  aria-pressed={!archive}
                  onClick={() => showArchive(false)}
                >
                  باز
                </button>
                <button
                  aria-pressed={archive}
                  onClick={() => showArchive(true)}
                >
                  ارسال شده
                </button>
              </div>
              {list.map(option)}
              {list.length === 0 && <p>فاکتوری پیدا نشد.</p>}
            </>
          )}
          {dialog === "totals" && (
            <>
              {Object.values(totals).map(({ num, line }, i) => (
                <div className="wk-money" key={i}>
                  {line.name}
                  <b>{amount(line, num)}</b>
                </div>
              ))}
              {pending.filter((x) => x.task.issues.length).map(option)}
              {!pending.some((x) => x.task.issues.length) && (
                <p>کسری باز ندارید.</p>
              )}
            </>
          )}
          {dialog === "reset" && (
            <>
              <p>نمونه‌ها به حالت اول برمی‌گردند.</p>
              <button
                className="wk-main"
                onClick={() => {
                  replace(initial);
                  pick(initial[0]?.id, role === "send" ? "send" : "work");
                }}
              >
                شروع دوباره
              </button>
            </>
          )}
          {dialog === "messages" && (
            <>
              {demo && (
                <p className="wk-info">
                  این پیام‌ها فقط نمونه‌اند. پیامک واقعی ارسال نمی‌شود.
                </p>
              )}
              {!reports.length && <p>هنوز رویدادی ثبت نشده است.</p>}
              {reports.map(({ order, n }) => (
                <div key={order.id + n.id} className="wk-notice">
                  <b>
                    فاکتور {digits(order.no)} •{" "}
                    {n.kind === "preparing" ? "شروع" : "تحویل به پست"}
                  </b>
                  <small>{when(n.at)}</small>
                  {n.status !== "covered" && <p>{message(n, order.no).text}</p>}
                  <strong className={alerts.has(n.status) ? "wk-problem" : ""}>
                    {smsLabels[n.status]}
                  </strong>
                </div>
              ))}
            </>
          )}
          {o && (
            <>
              {dialog === "history" && (
                <>
                  {o.task.sent.map((batch, i) => (
                    <div className="wk-notice" key={"batch" + i}>
                      <b>
                        ارسال {fa(i + 1)} • {summary(o, batch.quantities)}
                      </b>
                      {batch.boxes.map((b, k) => (
                        <p key={k}>
                          کارتن {fa(k + 1)} • سایز {fa(b.size)} • {fa(b.grams)}{" "}
                          گرم
                        </p>
                      ))}
                    </div>
                  ))}
                  {o.task.log.map((e, i) => (
                    <div className="wk-notice" key={i}>
                      <small>{when(e.at)}</small>
                      <p>{e.text}</p>
                    </div>
                  ))}
                  {!o.task.log.length && <p>هنوز اقدامی ثبت نشده است.</p>}
                </>
              )}
              {dialog === "short" && <Missing o={o} initial={row} act={act} />}
              {dialog === "pack" && <Cartons o={o} act={act} />}
              {dialog === "decide" && <Decide o={o} act={act} />}
              {dialog === "prior" && admin && (
                <>
                  <h3>
                    فاکتور {digits(o.no)} · {o.customer}
                  </h3>
                  <p>
                    {o.task.prior
                      ? "این فاکتور دوباره در کارگاه نمایش داده شود؟"
                      : "اگر کل سفارش قبلاً ارسال شده، آن را به فهرست ارسال‌شده‌ها ببرید."}{" "}
                    هیچ پیامک یا مرسوله‌ای ثبت نمی‌شود.
                  </p>
                  <button
                    className="wk-main"
                    onClick={() =>
                      act({ type: "prior", archived: !o.task.prior })
                    }
                  >
                    {o.task.prior ? "بازگرداندن" : "تأیید ارسال قبلی"}
                  </button>
                </>
              )}
              {dialog === "send" && nowBox && row !== undefined && (
                <>
                  <h3>
                    فاکتور {digits(o.no)} • کارتن {fa(row + 1)} •{" "}
                    {fa(nowBox.grams)} گرم
                  </h3>
                  <p>
                    آیا این کارتن را تحویل پست داده‌اید؟ ثبت در تاپین کافی نیست.
                  </p>
                  {pack?.boxes.filter((b) => !b.handedAt).length === 1 && (
                    <p className="wk-gold">
                      آخرین کارتن این نوبت است.{" "}
                      {demo
                        ? "پیش‌نمایش پیامک در بخش مدیر ظاهر می‌شود."
                        : "در صورت فعال بودن پیامک، مشتری مطلع می‌شود."}
                    </p>
                  )}
                  {manual && (
                    <p className="wk-gold">
                      ثبت دستی فقط برای بسته‌ای است که خارج از برنامه به پست
                      تحویل داده‌اید. در تاپین سفارشی ساخته نمی‌شود.
                    </p>
                  )}
                  <button
                    className="wk-main"
                    onClick={() =>
                      act({ type: "handover", index: row, manual: !!manual })
                    }
                  >
                    بله، تحویل پست شد
                  </button>
                </>
              )}
              {dialog === "resolve" && row !== undefined && (
                <>
                  <p>
                    این مورد رفع شده است؟ فقط همین مورد از نقص‌ها برداشته
                    می‌شود. تأیید ارسال با مدیر است.
                  </p>
                  <button
                    className="wk-main"
                    onClick={() => act({ type: "resolve", row })}
                  >
                    بله، رفع شد
                  </button>
                </>
              )}
              {dialog === "hold" && (
                <>
                  <p>
                    برای فاکتور {digits(o.no)} تا اجازهٔ بعدی شما هیچ بسته‌ای
                    آماده نخواهد شد.
                  </p>
                  <button
                    className="wk-main"
                    onClick={() => act({ type: "decide", plan: null })}
                  >
                    ثبت توقف
                  </button>
                </>
              )}
              {dialog === "reopen" && (
                <>
                  <p>این نوبت از صف ارسال به کارگاه برگردد؟</p>
                  <button
                    className="wk-main"
                    onClick={() => act({ type: "reopen" })}
                  >
                    بازگشت به کارگاه
                  </button>
                </>
              )}
            </>
          )}
        </Sheet>
      )}
      {notice && (
        <div className="wk-toast" role="status">
          {notice}
        </div>
      )}
    </main>
  );
}
