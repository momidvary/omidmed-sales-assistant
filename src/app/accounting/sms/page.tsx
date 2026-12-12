import { headers } from "next/headers";

import AppShell from "@/components/app-shell";
import { BANK_LABELS, type BankKey } from "@/lib/bank/sms";
import { createClient } from "@/lib/supabase/server";

import { ignoreBankSms, saveBankAccountLabel } from "../actions";
import styles from "../accounting.module.css";
import { AccountingTabs, formatDate, Notice, pendingCounts } from "../shared";

type AccountRow = { id: string; bank: BankKey; account_no: string; label: string | null };
type SmsRow = {
  id: string;
  sender: string | null;
  body: string;
  status: "unread" | "parsed" | "duplicate" | "ignored";
  reason: string | null;
  created_at: string;
};

const statusLabels: Record<SmsRow["status"], string> = {
  parsed: "ثبت شد",
  duplicate: "تکراری بود",
  unread: "خوانده نشد",
  ignored: "کنار گذاشته شد",
};

const reasonLabels: Record<string, string> = {
  no_amount: "مبلغ واریز یا برداشت پیدا نشد",
  no_date: "تاریخ پیدا نشد",
};

export default async function BankSmsPage({
  searchParams,
}: {
  searchParams: Promise<{ saved?: string; error?: string }>;
}) {
  const params = await searchParams;
  const supabase = await createClient();
  const host = (await headers()).get("host") ?? "your-app.vercel.app";
  const endpoint = `https://${host}/api/bank/sms`;

  const [counts, accounts, messages] = await Promise.all([
    pendingCounts(supabase),
    supabase.from("bank_accounts").select("id,bank,account_no,label").order("created_at"),
    supabase
      .from("bank_sms_messages")
      .select("id,sender,body,status,reason,created_at")
      .order("created_at", { ascending: false })
      .limit(40),
  ]);
  const missing = Boolean(accounts.error || messages.error);
  const smsRows = (messages.data ?? []) as SmsRow[];
  const unread = smsRows.filter((row) => row.status === "unread");

  const template = `{"key":"<BANK_SMS_SECRET>","from":"%from%","text":"%text%","receivedStamp":%receivedStamp%}`;

  return (
    <AppShell active="accounting" title="پیامک بانک" subtitle="ثبت خودکار واریز و برداشت از پیامک‌های بانک">
      <AccountingTabs active="sms" counts={{ deposits: counts.deposits, withdrawals: counts.withdrawals }} />
      <Notice saved={params.saved} error={params.error} />

      {missing ? (
        <div className={styles.alert}>
          جدول‌های پیامک بانک هنوز ساخته نشده‌اند. فایل <code>supabase/migrations/033_bank_sms.sql</code> را در Supabase →
          SQL Editor اجرا کنید.
        </div>
      ) : null}

      <section className={styles.card}>
        <h3>راه‌اندازی روی گوشی (یک بار)</h3>
        <ol className={styles.description}>
          <li>
            در Vercel → Settings → Environment Variables متغیر <code>BANK_SMS_SECRET</code> را با یک رمز طولانی (حداقل ۱۶
            حرف) بسازید و برنامه را دوباره Deploy کنید.
          </li>
          <li>
            روی گوشی اندروید برنامه <b>SMS to URL Forwarder</b> را نصب کنید.
          </li>
          <li>
            برای هر بانک یک قانون بسازید: فرستنده = شماره پیامک آن بانک، نشانی (URL):{" "}
            <code dir="ltr">{endpoint}</code>
          </li>
          <li>
            در قسمت JSON Template این متن را بگذارید و به جای <code>&lt;BANK_SMS_SECRET&gt;</code> همان رمز را بنویسید:
            <pre dir="ltr" className={styles.description}>
              {template}
            </pre>
          </li>
          <li>دکمه آزمایش را بزنید؛ پیامک آزمایشی باید پایین همین صفحه دیده شود.</li>
        </ol>
        <p className={styles.hint}>
          پیامک‌هایی که شبیه پیامک بانک نیستند ذخیره نمی‌شوند. واریزی که مبلغش دقیقاً با فاکتور تازه فقط یک مشتری جور
          باشد خودکار تأیید می‌شود (در «واریزها → تأییدشده» با برچسب «خودکار»)؛ بقیه برای تأیید شما می‌مانند. وقتی صورت‌حساب
          ماهانه را بارگذاری کنید، همان تراکنش‌ها دوباره ثبت نمی‌شوند و فقط جزئیاتشان کامل می‌شود.
        </p>
      </section>

      <section className={styles.card}>
        <h3>حساب‌ها</h3>
        {(accounts.data ?? []).length ? (
          <table className={styles.table}>
            <tbody>
              {((accounts.data ?? []) as AccountRow[]).map((account) => (
                <tr key={account.id}>
                  <td>{BANK_LABELS[account.bank] ?? account.bank}</td>
                  <td dir="ltr">{account.account_no}</td>
                  <td>
                    <form action={saveBankAccountLabel} className={styles.inlineForm}>
                      <input type="hidden" name="account_id" value={account.id} />
                      <input
                        type="text"
                        name="label"
                        defaultValue={account.label ?? ""}
                        placeholder="مثلاً حساب شرکت نوین توانبخش"
                        maxLength={80}
                      />
                      <button className={styles.secondary}>ذخیره نام</button>
                    </form>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <p className={styles.hint}>با رسیدن اولین پیامک هر حساب، آن حساب اینجا اضافه می‌شود.</p>
        )}
      </section>

      {unread.length ? (
        <section className={styles.card}>
          <h3>پیامک‌هایی که خوانده نشدند</h3>
          <p className={styles.hint}>
            شکل این پیامک‌ها هنوز برای برنامه آشنا نیست. اگر واریز یا برداشت است، متنش را بفرستید تا خواندنش اضافه شود.
          </p>
          {unread.map((row) => (
            <article key={row.id} className={styles.card}>
              <pre className={styles.description}>{row.body}</pre>
              <small>
                {row.sender ?? "—"} · {formatDate(row.created_at)} · {reasonLabels[row.reason ?? ""] ?? "خوانده نشد"}
              </small>
              <form action={ignoreBankSms} className={styles.inlineForm}>
                <input type="hidden" name="sms_id" value={row.id} />
                <button className={styles.ghost}>کنار بگذار</button>
              </form>
            </article>
          ))}
        </section>
      ) : null}

      <section className={styles.card}>
        <h3>آخرین پیامک‌های رسیده</h3>
        {smsRows.length ? (
          <table className={styles.table}>
            <tbody>
              {smsRows.map((row) => (
                <tr key={row.id}>
                  <td>{formatDate(row.created_at)}</td>
                  <td>{row.sender ?? "—"}</td>
                  <td>{row.body.split(/\r?\n/).filter(Boolean).slice(0, 4).join(" · ")}</td>
                  <td>{statusLabels[row.status]}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <p className={styles.hint}>هنوز پیامکی نرسیده است.</p>
        )}
      </section>
    </AppShell>
  );
}
