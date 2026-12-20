import Link from "next/link";
import { notFound } from "next/navigation";
import { workshopAccess } from "@/lib/workshop/access";
import { templates, fa, type NoticeKind } from "@/lib/workshop/flow";
import { patternVariables } from "@/lib/workshop/notifications";
import { patternSendingConfigured } from "@/lib/sms/melipayamak";
import { saveWorkshopSettings } from "./actions";
import "../workshop.css";

const results: Record<string, string> = {
  saved: "تغییرات ثبت شد.",
  configured:
    "تنظیمات ذخیره شد. اتصال را با اولین بسته در پنل تاپین بررسی کنید.",
  created:
    "حساب کارگاه ساخته شد. با همین ایمیل و رمز از صفحهٔ ورود برنامه وارد شوید.",
  date: "تاریخ شروع نمی‌تواند در آینده باشد یا فاکتورهایی را که کارشان شروع شده پنهان کند.",
  invalid: "اطلاعات فرم را دوباره بررسی کنید.",
  account: "ساخت حساب ممکن نشد. از ایمیل تازه و رمز قوی استفاده کنید.",
  patterns: "اتصال پنل و چهار شناسهٔ جداگانهٔ تأییدشده را بررسی کنید.",
  error: "ذخیره انجام نشد. صفحه را تازه کنید و دوباره تلاش کنید.",
};
const labels: Record<NoticeKind, string> = {
  preparing: "شروع آماده‌سازی",
  shipped: "تحویل کامل",
  partial: "ارسال بخشی از سفارش",
  remainder: "ارسال باقی‌مانده",
};
function dayLabel(day: string) {
  return new Date(day + "T12:00:00Z").toLocaleDateString("fa-IR", {
    timeZone: "Asia/Tehran",
    day: "numeric",
    month: "long",
    year: "numeric",
  });
}
function Toggle({ op, title }: { op: string; title: string }) {
  return (
    <form action={saveWorkshopSettings}>
      <button className="wk-outline" name="op" value={op}>
        {title}
      </button>
    </form>
  );
}
export default async function WorkshopSettings({
  searchParams,
}: {
  searchParams: Promise<{ result?: string }>;
}) {
  const a = await workshopAccess();
  if (!a || a.role !== "owner") notFound();
  const { result } = await searchParams;
  const email = a.packer
    ? (await a.admin.auth.admin.getUserById(a.packer)).data.user?.email
    : null;
  const weights = a.options.weights?.split(",") ?? [];
  const today = new Intl.DateTimeFormat("sv-SE", {
    timeZone: "Asia/Tehran",
  }).format(new Date());
  const start = Date.parse(today + "T12:00:00Z");
  const dates = Array.from({ length: 91 }, (_, i) =>
    new Date(start - i * 86400000).toISOString().slice(0, 10),
  );
  if (!dates.includes(a.from)) dates.push(a.from);
  return (
    <main className="wk" dir="rtl">
      <div className="wk-top">
        <div>
          <b>تنظیمات دفتر</b>
          <Link href="/workshop">بازگشت به دفتر</Link>
        </div>
      </div>
      <div className="wk-shell wk-settings">
        {result && Object.hasOwn(results, result) && (
          <p
            role="status"
            className={
              ["configured", "created", "saved"].includes(result)
                ? "wk-info"
                : "wk-error"
            }
          >
            {results[result]}
          </p>
        )}
        <section className="wk-card">
          <h2>حساب خانم محمودی</h2>
          <p>
            این حساب فقط دفتر کارگاه، فاکتور و نشانی را می‌بیند. تصمیم دربارهٔ
            کسری‌ها و تحویل به پست با مدیر است.
          </p>
          {a.packer ? (
            <>
              <p>
                <strong>
                  {a.active ? "دسترسی فعال است" : "دسترسی متوقف است"}
                </strong>{" "}
                · <bdi>{email}</bdi>
              </p>
              <Toggle
                op={a.active ? "pause" : "resume"}
                title={
                  a.active ? "توقف دسترسی کارگاه" : "فعال کردن دوبارهٔ دسترسی"
                }
              />
            </>
          ) : (
            <form action={saveWorkshopSettings}>
              <label>
                ایمیل جدید مسئول کارگاه
                <input
                  dir="ltr"
                  type="email"
                  name="email"
                  autoComplete="off"
                  maxLength={180}
                  required
                />
              </label>
              <label>
                رمز اختصاصی، دست‌کم ۱۰ نویسه
                <input
                  type="password"
                  dir="ltr"
                  name="password"
                  autoComplete="new-password"
                  minLength={10}
                  maxLength={72}
                  required
                />
              </label>
              <small>
                از ایمیل استفاده‌نشده در برنامه و رمز جدا از حساب مدیر استفاده
                کنید. پیام دعوت ارسال نمی‌شود.
              </small>
              <button className="wk-main" name="op" value="create">
                ساخت حساب کارگاه
              </button>
            </form>
          )}
        </section>
        <section className="wk-card">
          <h2>شروع دفتر</h2>
          <form action={saveWorkshopSettings}>
            <label>
              فاکتورهای فروش هلو از این روز نمایش داده شوند
              <select name="day" defaultValue={a.from}>
                {dates.map((d) => (
                  <option key={d} value={d}>
                    {dayLabel(d)}
                  </option>
                ))}
              </select>
            </label>
            <button className="wk-outline" name="op" value="date">
              ذخیرهٔ تاریخ شروع
            </button>
          </form>
        </section>
        <section className="wk-card">
          <h2>تاپین · {a.connected ? "تنظیم شده" : "خاموش"}</h2>
          <p>
            پس از ثبت وزن و سایز، هر کارتن با مشخصات کامل برای بررسی شما در
            تاپین ثبت می‌شود. تأیید و پرداخت فقط در پنل تاپین است.
          </p>
          {a.connected && (
            <Toggle op="tapin-off" title="خاموش کردن ثبت خودکار" />
          )}
          <details>
            <summary>تنظیم اتصال تاپین</summary>
            <form action={saveWorkshopSettings}>
              <p>
                شناسه و توکن فروشگاه را از بخش «یکپارچه‌سازی» پنل تاپین بگیرید.
                توکن در خزانهٔ رمزگذاری‌شده ذخیره می‌شود.
              </p>
              <label>
                شناسهٔ فروشگاه
                <input
                  name="shop"
                  dir="ltr"
                  required
                  defaultValue={a.options.shop}
                  autoComplete="off"
                />
              </label>
              <label>
                توکن تاپین{" "}
                {a.options.shop ? "(در صورت تغییر فروشگاه یا توکن)" : ""}
                <input
                  name="token"
                  dir="ltr"
                  type="password"
                  required={!a.options.shop}
                  autoComplete="new-password"
                />
              </label>
              <label>
                سرویس پستی
                <select
                  name="service"
                  required
                  defaultValue={a.options.service ?? ""}
                >
                  <option value="">انتخاب کنید</option>
                  <option value="1">پیشتاز</option>
                  <option value="3">ویژه</option>
                  <option value="5">اکسپرس</option>
                </select>
              </label>
              <label>
                کرایه
                <select
                  name="payment"
                  required
                  defaultValue={a.options.payment ?? ""}
                >
                  <option value="">انتخاب کنید</option>
                  <option value="1">با فروشگاه</option>
                  <option value="2">پس‌کرایه</option>
                </select>
              </label>
              <label>
                بیمه
                <select
                  name="insurance"
                  required
                  defaultValue={a.options.insurance ?? ""}
                >
                  <option value="">انتخاب کنید</option>
                  <option value="0">پست</option>
                  <option value="1">تاپین</option>
                </select>
              </label>
              <b>وزن کارتن خالی با لوازم بسته‌بندی به گرم</b>
              <p>
                اگر وزن را نمی‌دانید، خالی بگذارید تا موقع ثبت مرسوله از شما
                پرسیده شود.
              </p>
              <div className="wk-tares">
                {Array.from({ length: 9 }, (_, i) => (
                  <label key={i}>
                    سایز {fa(i + 1)}
                    <input
                      name={"tare" + i}
                      inputMode="numeric"
                      maxLength={5}
                      defaultValue={weights[i] ?? ""}
                    />
                  </label>
                ))}
              </div>
              <label className="wk-consent">
                <input type="checkbox" required name="confirm" value="yes" />
                سایزها و مبلغ به تومان را بررسی کردم. ثبت «تحت بررسی» برای
                بسته‌های بعدی فعال شود.
              </label>
              <button className="wk-main" name="op" value="tapin">
                ذخیره و فعال کردن تاپین
              </button>
            </form>
          </details>
        </section>
        <section className="wk-card">
          <h2>پیامک کارگاه · {a.sms ? "فعال" : "خاموش"}</h2>
          <p>
            در صورت ارسال پیام ثبت سفارش، شروع آماده‌سازی دوباره پیامک نمی‌شود.
            پیام ارسال فقط بعد از تحویل آخرین کارتن هر نوبت به پست می‌رود.
          </p>
          {a.sms && <Toggle op="sms-off" title="خاموش کردن پیامک کارگاه" />}
          <details>
            <summary>الگوهای ملی‌پیامک</summary>
            <form action={saveWorkshopSettings}>
              <p>
                شناسهٔ الگوهای تأییدشده را با همین ترتیب متغیرها وارد کنید. متغیر
                اول شمارهٔ فاکتور و متغیر دوم تعداد کارتن‌هاست.
              </p>
              {(Object.keys(labels) as NoticeKind[]).map((k) => (
                <label key={k}>
                  {labels[k]}
                  <small>{templates[k]}</small>
                  <input
                    inputMode="numeric"
                    placeholder="شناسهٔ الگو"
                    name={patternVariables[k]}
                    defaultValue={a.patterns[patternVariables[k]]}
                    maxLength={12}
                    required
                  />
                </label>
              ))}
              <label className="wk-consent">
                <input type="checkbox" name="confirm" value="yes" required />
                متن و شناسه‌ها را تأیید می‌کنم و ارسال واقعی برای رویدادهای بعدی
                فعال شود.
              </label>
              {!patternSendingConfigured() && (
                <p>اتصال به ملی‌پیامک تنظیم نشده است.</p>
              )}
              <button
                className="wk-main"
                disabled={!patternSendingConfigured()}
                name="op"
                value="sms"
              >
                فعال کردن پیامک کارگاه
              </button>
            </form>
          </details>
        </section>
      </div>
    </main>
  );
}
