import { useEffect, useState } from "react";
import {
  batchValue,
  type Draft,
  type Region,
  type Destination,
} from "@/lib/workshop/dispatch";
import {
  digits,
  fa,
  latin,
  type Order,
  type Command,
} from "@/lib/workshop/flow";

export type LoadDraft = (
  id: string,
  revision: number,
) => Promise<{ draft: Draft; regions: Region[]; matched: boolean } | null>;
type Details = NonNullable<Awaited<ReturnType<LoadDraft>>>;
export function TapinForm({
  o,
  load,
  act,
  demo,
}: {
  demo: boolean;
  o: Order;
  load: LoadDraft;
  act: (cmd: Command) => void;
}) {
  const [details, set] = useState<Details | null>();
  useEffect(() => {
    let stopped = false;
    load(o.id, o.revision)
      .then((data) => {
        if (!stopped) {
          if (data && demo) {
            const boxes = o.task.pending!.boxes;
            data.draft.tare = boxes.map(() => 0);
            data.draft.values = boxes.map(() =>
              boxes.length === 1 ? batchValue(o) : 0,
            );
          }
          set(data);
        }
      })
      .catch(() => {
        if (!stopped) set(null);
      });
    return () => {
      stopped = true;
    };
  }, [load, o, demo]);
  if (!details)
    return (
      <p>
        {details === null
          ? "ارتباط با تاپین برقرار نشد. اتصال و تنظیمات را بررسی کنید."
          : "در حال خواندن مشخصات از تاپین…"}
      </p>
    );
  const { draft: d, regions } = details;
  const dst = d.destination;
  const change = (fields: Partial<Draft>) =>
    set({ ...details, draft: { ...d, ...fields } });
  const dest = (fields: Partial<Destination>) =>
    change({ destination: { ...dst, ...fields } });
  const field = (key: keyof Destination, title: string, numeric = false) => (
    <label>
      {title}
      <input
        required
        inputMode={numeric ? "numeric" : "text"}
        dir={numeric ? "ltr" : "rtl"}
        value={dst[key]}
        onChange={(e) =>
          dest({ [key]: numeric ? latin(e.target.value) : e.target.value })
        }
      />
    </label>
  );
  const menus = (
    key: "payment" | "service" | "insurance",
    title: string,
    choices: string[][],
  ) => (
    <label className="wk-pair">
      {title}
      <select
        required
        value={d[key]}
        onChange={(e) => change({ [key]: e.target.value })}
      >
        <option value="">انتخاب کنید</option>
        {choices.map(([v, t]) => (
          <option key={v} value={v}>
            {t}
          </option>
        ))}
      </select>
    </label>
  );
  const total = batchValue(o);
  const region = regions.find((p) => String(p.code) === dst.province);
  const validPrice =
    total === 0 || d.values.reduce((a, b) => a + b, 0) === total;
  return (
    <form
      className="wk-tapin"
      onSubmit={(e) => {
        e.preventDefault();
        act({ type: "tapin", draft: d });
      }}
    >
      {demo && (
        <p className="wk-info">
          این تمرین آفلاین است. برای نشانی از متن نمونه استفاده کنید.
        </p>
      )}
      <p className="wk-gold">
        اطلاعات گیرنده و ارزش کالاها را با فاکتور {digits(o.no)} تطبیق دهید.
        تأیید نهایی را در خود تاپین انجام دهید.
      </p>
      {field("first", "نام")}
      {field("last", "نام خانوادگی")}
      {field("mobile", "همراه گیرنده", true)}
      <label className="wk-pair">
        استان
        <select
          required
          value={dst.province}
          onChange={(e) => dest({ province: e.target.value, city: "" })}
        >
          <option value="">انتخاب استان</option>
          {regions.map((p) => (
            <option key={p.code} value={p.code}>
              {p.title}
            </option>
          ))}
        </select>
      </label>
      <label className="wk-pair">
        شهر
        <select
          required
          value={dst.city}
          onChange={(e) => dest({ city: e.target.value })}
        >
          <option value="">انتخاب شهر</option>
          {region?.cities.map((p) => (
            <option key={p.code} value={p.code}>
              {p.title}
            </option>
          ))}
        </select>
      </label>
      {field("postal", "کدپستی ۱۰ رقمی", true)}
      <label>
        نشانی
        <textarea
          required
          minLength={10}
          maxLength={300}
          value={dst.address}
          onChange={(e) => dest({ address: e.target.value })}
        />
      </label>
      {menus("payment", "کرایه", [
        ["1", "با فروشگاه"],
        ["2", "پس‌کرایه"],
      ])}
      {menus("service", "سرویس", [
        ["1", "پیشتاز"],
        ["3", "ویژه"],
        ["5", "اکسپرس"],
      ])}
      {menus("insurance", "بیمه تاپین", [
        ["1", "بله"],
        ["0", "خیر"],
      ])}
      {o.task.pending!.boxes.map((b, i) => (
        <div key={i}>
          <h3 className="wk-panel-title">
            کارتن {fa(i + 1)} • {fa(b.grams)} گرم
          </h3>
          {(["tare", "values"] as const).map((key) => (
            <label key={key}>
              {key === "tare" ? "بسته‌بندی خالی به گرم" : "ارزش کالا به تومان"}
              <input
                inputMode="numeric"
                required
                pattern="[0-9]+"
                dir="ltr"
                value={d[key][i] || ""}
                onChange={(e) => {
                  const n = latin(e.target.value);
                  if (/^\d{0,12}$/.test(n))
                    change({
                      [key]: d[key].map((v, j) => (j === i ? Number(n) : v)),
                    });
                }}
              />
            </label>
          ))}
        </div>
      ))}
      {total > 0 && (
        <p className={validPrice ? "wk-info" : "wk-gold"}>
          جمع ارزش کالاها باید {fa(total)} تومان باشد.
        </p>
      )}
      <button
        className="wk-main"
        disabled={
          !validPrice ||
          !/^09\d{9}$/.test(dst.mobile) ||
          !/^[1-9]\d{9}$/.test(dst.postal) ||
          d.tare.some(
            (n, i) => n <= 0 || n >= o.task.pending!.boxes[i].grams,
          ) ||
          d.values.some((n) => n <= 0)
        }
      >
        {demo ? "تمرین ثبت تحت بررسی" : "فقط ثبت تحت بررسی"}
      </button>
    </form>
  );
}
