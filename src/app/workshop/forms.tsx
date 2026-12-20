import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  available,
  digits,
  quantityOK,
  fa,
  latin,
  remaining,
  summary,
  targets,
  type Order,
  type Command,
  type Item,
} from "@/lib/workshop/flow";

type CommandProps = { o: Order; act: (cmd: Command) => void };
export const amount = (l: Item, n = l.qty) =>
  fa(n) + (l.unit ? " " + l.unit : "");
export function Sheet({
  title,
  close,
  children,
}: {
  title: string;
  close: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return (
    <dialog ref={ref} aria-label={title} onCancel={close}>
      <header>
        <h2>{title}</h2>
        <button className="wk-x" aria-label="بستن" onClick={close}>
          ×
        </button>
      </header>
      <div className="wk-content">{children}</div>
    </dialog>
  );
}

function number(x: string) {
  const value = latin(x);
  return /^\d+(?:\.\d{1,3})?$/.test(value) ? Number(value) : NaN;
}
export function Missing({
  o,
  act,
  initial,
}: { initial?: number } & CommandProps) {
  const [row, setRow] = useState(initial ?? -2);
  const prev = o.task.issues.find((s) => s.row === row);
  const [qty, setQty] = useState(prev ? digits(String(prev.missing)) : "");
  const [note, setNote] = useState(prev?.note ?? "");
  const n = number(qty),
    limit = remaining(o)[row];
  const item = o.lines[row];
  const good =
    row === -1
      ? note.trim() !== ""
      : n > 0 && n <= limit && quantityOK(item, n);
  if (row === -2)
    return (
      <>
        <h3>کدام کالا کم است؟</h3>
        {o.lines.map(
          (l, i) =>
            remaining(o)[i] > 0 && (
              <button
                className="wk-pick"
                key={i}
                onClick={() => {
                  const prior = o.task.issues.find((s) => s.row === i);
                  setRow(i);
                  setQty(prior ? digits(String(prior.missing)) : "");
                  setNote(prior?.note ?? "");
                }}
              >
                {l.name}
                <span>‹</span>
              </button>
            ),
        )}
        <button
          className="wk-pick"
          onClick={() => {
            setRow(-1);
            setNote(o.task.issues.find((s) => s.row === -1)?.note ?? "");
          }}
        >
          مشکل دیگر<span>‹</span>
        </button>
      </>
    );
  return (
    <>
      {item && (
        <>
          <h3>{item.name}</h3>
          <label>
            چند {item.unit || "واحد"} کم است؟
            <input
              inputMode="decimal"
              placeholder={"تا " + fa(limit)}
              value={qty}
              maxLength={10}
              onChange={(e) => setQty(e.target.value)}
            />
          </label>
          {qty && !good && (
            <p role="alert">
              تعداد {item.unit && Number.isInteger(item.qty) ? "صحیح " : ""}بین
              صفر و {fa(limit)} وارد کنید.
            </p>
          )}
        </>
      )}
      <label>
        {item ? "یادداشت دلخواه" : "شرح مشکل"}
        <textarea
          value={note}
          maxLength={180}
          onChange={(e) => setNote(e.target.value)}
        />
      </label>
      <button
        className="wk-main"
        disabled={!good}
        onClick={() =>
          act({
            type: "short",
            issue: { row, missing: row === -1 ? 0 : n, note },
          })
        }
      >
        ثبت برای مدیر
      </button>
    </>
  );
}

export function Decide({ o, act }: CommandProps) {
  const max = available(o);
  const [values, set] = useState(
    (o.task.permission?.quantities ?? max).map((n) => digits(String(n))),
  );
  const [note, setNote] = useState(o.task.permission?.note ?? "");
  const q = values.map(number),
    rest = remaining(o).map((n, i) => n - q[i]);
  const ready =
    q.every((v, i) => quantityOK(o.lines[i], v) && v <= max[i]) &&
    q.some((n) => n > 0) &&
    (!o.task.issues.length || rest.some((n) => n > 0));
  return (
    <>
      <p>تعداد مجاز این نوبت را مشخص کنید. اگر کالایی نباید برود، صفر بزنید.</p>
      {o.lines.map((l, i) => (
        <label className="wk-pair" key={i}>
          <span>
            {l.name}
            <small>حداکثر {amount(l, max[i])}</small>
          </span>
          <input
            value={values[i]}
            inputMode="decimal"
            maxLength={10}
            onChange={(e) =>
              set(values.map((s, k) => (k === i ? e.target.value : s)))
            }
          />
        </label>
      ))}
      <p className="wk-gold">
        {!ready
          ? "با نقص باز، کل سفارش قابل ارسال نیست. تعدادها را کنترل کنید."
          : rest.some((n) => n > 0)
            ? "مانده پس از تحویل • " + summary(o, rest)
            : "پس از تحویل، کل فاکتور بسته می‌شود."}
      </p>
      <label>
        یادداشت دلخواه برای کارگاه
        <textarea
          value={note}
          onChange={(e) => setNote(e.target.value)}
          maxLength={180}
        />
      </label>
      <button
        className="wk-main"
        disabled={!ready}
        onClick={() => act({ type: "decide", plan: { quantities: q, note } })}
      >
        تأیید همین نوبت
      </button>
    </>
  );
}
type Draft = { size: number; weight: string; kg: boolean };
const emptyCarton = (): Draft => ({ size: 0, weight: "", kg: true });
function toGrams(b: Draft) {
  return b.kg ? Math.round(number(b.weight) * 1000) : number(b.weight);
}
function weightOK(n: number) {
  return Number.isInteger(n) && n >= 50 && n <= 30000;
}
export function Cartons({ o, act }: CommandProps) {
  const [rows, set] = useState<Draft[]>([emptyCarton()]);
  const [current, focus] = useState(0);
  const b = rows[current],
    g = toGrams(b);
  const good = weightOK(g) && b.size > 0;
  const edit = (change: Partial<Draft>) =>
    set(rows.map((x, i) => (current === i ? { ...x, ...change } : x)));
  const valid = rows.every((r) => weightOK(toGrams(r)) && r.size > 0);
  return (
    <div className="wk-cartons">
      <div className="wk-row">
        <h3>کارتن {fa(current + 1)}</h3>
        {rows.length > 1 && (
          <button
            onClick={() => {
              set(rows.filter((_, i) => i !== current));
              focus(0);
            }}
          >
            حذف این کارتن
          </button>
        )}
      </div>
      {rows.length > 1 && (
        <div className="wk-switch">
          {rows.map((r, i) => (
            <button
              key={i}
              aria-pressed={i === current}
              onClick={() => focus(i)}
            >
              {fa(i + 1)}
              {r.size && weightOK(toGrams(r)) ? " ✓" : ""}
            </button>
          ))}
        </div>
      )}
      <div className="wk-weight">
        <label htmlFor="wk-w">وزن روی ترازو</label>
        <div className="wk-switch">
          {[true, false].map((kg) => (
            <button
              key={String(kg)}
              aria-pressed={b.kg === kg}
              onClick={() =>
                edit({
                  kg,
                  weight: Number.isInteger(g)
                    ? digits(String(g / (kg ? 1000 : 1)))
                    : "",
                })
              }
            >
              {kg ? "کیلوگرم" : "گرم"}
            </button>
          ))}
        </div>
      </div>
      <input
        id="wk-w"
        inputMode="decimal"
        autoComplete="off"
        maxLength={9}
        placeholder={b.kg ? "مثلاً ۱۰" : "مثلاً ۱۰۰۰۰"}
        value={b.weight}
        onChange={(e) => edit({ weight: e.target.value })}
      />
      {b.weight && !weightOK(g) && (
        <p role="alert">وزن باید بین ۵۰ و ۳۰٬۰۰۰ گرم باشد.</p>
      )}
      <h3>سایز کارتن</h3>
      <div className="wk-sizes">
        {Array.from({ length: 9 }, (_, i) => (
          <button
            key={i}
            aria-pressed={b.size === i + 1}
            onClick={() => edit({ size: i + 1 })}
          >
            {fa(i + 1)}
          </button>
        ))}
      </div>
      <button
        className="wk-outline"
        disabled={!good || rows.length === 50}
        onClick={() => {
          focus(rows.length);
          set([...rows, emptyCarton()]);
        }}
      >
        ＋ یک کارتن دیگر
      </button>
      <details>
        <summary>اقلام این نوبت</summary>
        <p>{summary(o, targets(o))}</p>
      </details>
      {valid && rows.length > 1 && (
        <p>
          {fa(rows.length)} کارتن •{" "}
          {fa(rows.reduce((t, r) => t + toGrams(r), 0))} گرم
        </p>
      )}
      <button
        className="wk-main"
        disabled={!valid}
        onClick={() =>
          act({
            type: "pack",
            boxes: rows.map((r) => ({ grams: toGrams(r), size: r.size })),
          })
        }
      >
        {fa(rows.length)} کارتن آماده شد
      </button>
    </div>
  );
}
