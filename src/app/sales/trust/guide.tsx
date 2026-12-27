"use client";
import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  knownCity,
  safeName,
  methods,
  type Product,
  type Grant,
} from "@/lib/sales/trust";
import { normalizeSearchText, persianLetters } from "@/lib/search/normalize";
import {
  freight,
  qualityQuestion,
} from "../../../../tools/omidmed-local/guidance";
import { grant, revoke, resolveReference } from "./actions";
import css from "./guide.module.css";

type Person = {
  id: string;
  name: string;
  city: string | null;
  status: string;
  archived_at: string | null;
};
type Props = {
  person: Person | null;
  products: Product[];
  purchased: Product[];
  owner: boolean;
  grants: Grant[];
};
const title = (p: Product) =>
  persianLetters(p.product_name) + " · " + p.article_code;
function Draft({ text }: { text: string }) {
  const [status, set] = useState("");
  return (
    <div className={css.draft}>
      <div>{text}</div>
      <button
        type="button"
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(text);
            set("کپی شد");
          } catch {
            set("متن را دستی کپی کنید");
          }
        }}
      >
        {status || "کپی متن"}
      </button>
    </div>
  );
}
function ProductChoice({
  items,
  value,
  select,
  disabled,
}: {
  items: Product[];
  value: string;
  select: (code: string) => void;
  disabled: boolean;
}) {
  const [q, set] = useState("");
  const choices = items.filter((p) =>
    normalizeSearchText(title(p)).includes(normalizeSearchText(q)),
  );
  return (
    <>
      <label>
        جست‌وجوی کالا
        <input
          type="search"
          placeholder="نام یا کد هلو"
          value={q}
          disabled={disabled}
          onChange={(e) => {
            set(e.target.value);
            select("");
          }}
        />
      </label>
      <label>
        مدل دقیق
        <select
          disabled={disabled}
          value={value}
          onChange={(e) => select(e.target.value)}
        >
          <option value="">
            {choices.length ? "یک مدل انتخاب کنید" : "کالایی پیدا نشد"}
          </option>
          {choices.map((p) => (
            <option key={p.article_code} value={p.article_code}>
              {title(p)}
            </option>
          ))}
        </select>
      </label>
    </>
  );
}
function Permissions({
  person,
  purchased,
  grants,
}: {
  person: Person;
  purchased: Product[];
  grants: Grant[];
}) {
  const router = useRouter();
  const [code, choose] = useState(""),
    [label, name] = useState(""),
    [via, channel] = useState(""),
    [ok, confirm] = useState(false);
  const [notice, set] = useState("");
  const [pending, start] = useTransition();
  const product = purchased.find((p) => p.article_code === code);
  const city = knownCity(person.city);
  const available = purchased.filter(
    (p) => !grants.some((g) => g.article_code === p.article_code),
  );
  const enabled = !!city && person.status === "active" && !person.archived_at;
  const request =
    product && safeName(label.trim())
      ? `سلام، اجازه می‌دهید فقط به خریداران همین مدل «${persianLetters(product.product_name)}» در ${city} بگوییم «${label.trim()}» این محصول را از امیدمد خریده‌اند و می‌توانند از شما دربارهٔ تجربه‌تان بپرسند؟ شماره و نشانی شما را نمی‌دهیم. هر زمان بخواهید، معرفی را متوقف می‌کنیم. اگر موافقید لطفاً همین نام و مدل را تأیید کنید.`
      : "";
  function run(fn: () => Promise<string>, success: string) {
    set("");
    start(async () => {
      try {
        const error = await fn();
        set(error || success);
        if (!error) {
          choose("");
          name("");
          channel("");
          confirm(false);
          router.refresh();
        }
      } catch {
        set("ارتباط قطع شد. پیش از تلاش دوباره، صفحه را تازه کنید.");
      }
    });
  }
  return (
    <section className={css.registry}>
      <h2>اجازهٔ معرفی «{person.name}» به دیگران</h2>
      <p>
        فقط مدیر می‌تواند اجازه ثبت یا لغو کند. اجازه برای یک شهر و یک مدل است.
        نام و شماره از پرونده کپی نمی‌شود.
      </p>
      {grants.length === 0 ? (
        <p>هنوز اجازه‌ای برای این پرونده ثبت نشده است.</p>
      ) : (
        grants.map((g) => (
          <div className={css.row} key={g.id}>
            <div>
              <strong>
                {g.public_label} · {g.city}
              </strong>{" "}
              · {title(g)}
              <p>
                {methods[g.consent_via as keyof typeof methods]} · ثبت{" "}
                {new Date(g.granted_at).toLocaleDateString("fa-IR", {
                  timeZone: "Asia/Tehran",
                })}
                {(!enabled ||
                  g.city !== person.city ||
                  !purchased.some(
                    (p) =>
                      p.article_code === g.article_code &&
                      p.product_name === g.product_name,
                  )) &&
                  " · فعلاً قابل معرفی نیست"}
              </p>
            </div>
            <button
              className={css.cancel}
              disabled={pending}
              onClick={() =>
                run(
                  () => revoke(g.id),
                  "اجازه لغو شد. متن‌های قبلاً کپی‌شده را استفاده نکنید.",
                )
              }
            >
              لغو اجازه
            </button>
          </div>
        ))
      )}
      {notice && <strong role="status">{notice}</strong>}
      {!city ? (
        <p>شهر معتبر ثبت نشده است. ابتدا شهر را در پرونده بررسی کنید.</p>
      ) : !enabled ? (
        <p>ثبت اجازه فقط برای خریدار فعال امکان دارد.</p>
      ) : !available.length ? (
        <p>مدل واجد شرایط دیگری در خریدهای هلو وجود ندارد.</p>
      ) : (
        <details>
          <summary>ثبت اجازهٔ جدید در {city}</summary>
          <div className={css.fields}>
            <ProductChoice
              items={available}
              value={code}
              disabled={pending}
              select={(c) => {
                choose(c);
                confirm(false);
              }}
            />
            <label>
              نام مجاز برای معرفی
              <input
                maxLength={70}
                disabled={pending}
                placeholder="فقط نام فارسی، بدون شماره"
                value={label}
                onChange={(e) => {
                  name(e.target.value);
                  confirm(false);
                }}
              />
            </label>
            <label>
              اجازه را از کجا گرفتید؟
              <select
                disabled={pending}
                value={via}
                onChange={(e) => {
                  channel(e.target.value);
                  confirm(false);
                }}
              >
                <option value="">انتخاب کنید</option>
                {Object.entries(methods).map(([v, t]) => (
                  <option key={v} value={v}>
                    {t}
                  </option>
                ))}
              </select>
            </label>
          </div>
          {label && !safeName(label.trim()) && (
            <p>فقط حروف فارسی و فاصله وارد کنید.</p>
          )}
          {request && (
            <>
              <h3>متن پیشنهادی برای گرفتن اجازه</h3>
              <Draft key={request} text={request} />
            </>
          )}
          <label className={css.check}>
            <input
              type="checkbox"
              disabled={pending || !via || !request}
              checked={ok}
              onChange={(e) => confirm(e.target.checked)}
            />
            خریدار صریحاً با معرفی به همین نام، برای همین مدل در {city} موافقت
            کرده است.
          </label>
          <button
            disabled={pending || !ok || !via || !request}
            onClick={() =>
              product &&
              run(
                () =>
                  grant(
                    { customer: person.id, city: person.city!, product },
                    label.trim(),
                    via,
                    ok,
                  ),
                "اجازه ثبت شد.",
              )
            }
          >
            ثبت اجازهٔ خریدار
          </button>
        </details>
      )}
    </section>
  );
}

export default function Guide({
  person,
  products,
  purchased,
  owner,
  grants,
}: Props) {
  const [amount, change] = useState(""),
    [code, choose] = useState("");
  const [notice, set] = useState(""),
    [pending, start] = useTransition();
  const city = knownCity(person?.city ?? null);
  const shipping = freight(amount);
  const product = products.find((p) => p.article_code === code);
  const question = qualityQuestion(product?.product_name ?? "");
  function check(copy: boolean) {
    if (!person?.city || !product) return;
    const input = { customer: person.id, city: person.city, product };
    set("");
    start(async () => {
      try {
        const { reply, message } = await resolveReference(input);
        if (!reply) {
          set(message);
          return;
        }
        if (copy && reply === notice) {
          try {
            await navigator.clipboard.writeText(reply);
            set(
              "متن معرفی مجاز کپی شد. پیش از ارسال، نام مخاطب و مدل را کنترل کنید.",
            );
            return;
          } catch {
            set("کپی خودکار ممکن نشد. دوباره بررسی کنید.");
            return;
          }
        }
        set(reply);
      } catch {
        set("استعلام ممکن نشد. نامی معرفی نکنید.");
      }
    });
  }
  return (
    <div className={css.wrap}>
      <div className={css.head}>
        {person ? (
          <Link href={`/customers/${person.id}`}>
            پروندهٔ {person.name} · {city || "شهر نامشخص"}
          </Link>
        ) : (
          <Link href="/sales/desk">
            برای معرفی هم‌شهری ابتدا مخاطب را در میز کار انتخاب کنید
          </Link>
        )}
        <span>فقط پیش‌نویس · هیچ پیامی ارسال نمی‌شود</span>
      </div>
      <div className={css.grid}>
        <section>
          <h2>مشتری دربارهٔ کیفیت تردید دارد</h2>
          <div className={css.fields}>
            <ProductChoice
              items={products}
              value={code}
              disabled={pending}
              select={(c) => {
                choose(c);
                set("");
              }}
            />
          </div>
          <Draft key={question} text={question} />
          <p>
            بعد از پاسخ، اگر عکس یا فیلم واقعی همین مدل را دارید، پیشنهاد کنید
            برایش بفرستید.
          </p>
          {person &&
            (!city || person.archived_at ? (
              <p>برای معرفی، مخاطب باید پروندهٔ باز و شهر مشخص داشته باشد.</p>
            ) : (
              <>
                <button
                  disabled={!product || pending}
                  onClick={() => check(false)}
                >
                  {pending ? "در حال بررسی…" : `بررسی معرفی در ${city}`}
                </button>
                {notice && <div role="status">{notice}</div>}
                {notice.startsWith("با اجازهٔ") && (
                  <button onClick={() => check(true)} disabled={pending}>
                    بررسی دوباره و کپی معرفی
                  </button>
                )}
              </>
            ))}
        </section>
        <section>
          <h2>هزینهٔ حمل تا شهر مشتری</h2>
          <p>
            برای خرید بیشتر از ۲۰ میلیون تومان، ارسال رایگان است. خودِ ۲۰ میلیون
            مشمول نیست.
          </p>
          <label>
            جمع خرید بدون کرایه (تومان)
            <input
              inputMode="numeric"
              autoComplete="off"
              placeholder="مثلاً ۲۰٬۰۰۰٬۰۰۰"
              value={amount}
              onChange={(e) => change(e.target.value)}
            />
          </label>
          {shipping ? (
            <>
              <strong role="status">{shipping.hint}</strong>
              <Draft key={shipping.message} text={shipping.message} />
            </>
          ) : amount.trim() ? (
            <p role="alert">مبلغ مثبت را به تومان کامل بنویسید.</p>
          ) : null}
        </section>
      </div>
      {owner && person && (
        <Permissions person={person} purchased={purchased} grants={grants} />
      )}
    </div>
  );
}
