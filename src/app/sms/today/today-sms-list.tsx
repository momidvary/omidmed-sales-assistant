"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";

import type { Likelihood } from "@/lib/sales/purchase-timing";
import type { DismissalChoice, DismissedCustomer } from "@/lib/sms/daily-dismissals";
import { sendDailyQueue, type ListViewTarget } from "@/lib/sms/list-view";
import { setDailySmsDismissal } from "./actions";
import styles from "./today.module.css";

export type TodayTarget = ListViewTarget & {
  name: string;
  /** How the SMS addresses the customer ("دکتر …" for a bare name). */
  greeting: string;
  phone: string | null;
  kindLabel: string;
  likelihood: Likelihood | null;
  reasons: string[];
  note: string | null;
  draft: string;
  patternAllowed: boolean;
  patternText: string;
};

type Channel = "pattern" | "text";
type Result = { ok: boolean; text: string };
type AiSuggestion = { title: string; text: string };

// Same storage key as the poster maker and the profile's pattern buttons.
const CONTACT_STORAGE_KEY = "omidmed.poster.phones";
const number = new Intl.NumberFormat("fa-IR");

const hiddenDate = new Intl.DateTimeFormat("fa-IR", { dateStyle: "medium", timeZone: "UTC" });
const dismissalChoices: { value: DismissalChoice; label: string }[] = [
  { value: "today", label: "فقط امروز" },
  { value: "week", label: "۷ روز" },
  { value: "month", label: "۳۰ روز" },
  { value: "indefinite", label: "تا وقتی برگردانم" },
];

const likelihoodLabels: Record<Likelihood, string> = { high: "زیاد", medium: "متوسط", low: "کم" };

const aiPurpose: Record<string, string> = {
  first_purchase: "general",
  reorder: "reorder",
  winback: "reorder",
  declining: "reorder",
  quote: "quote",
  scheduled: "general",
};

function readContact() {
  try {
    return (window.localStorage.getItem(CONTACT_STORAGE_KEY) ?? "").split("\n")[0]?.trim() ?? "";
  } catch {
    return "";
  }
}

function saveContact(value: string) {
  try {
    const rest = (window.localStorage.getItem(CONTACT_STORAGE_KEY) ?? "").split("\n").slice(1);
    window.localStorage.setItem(CONTACT_STORAGE_KEY, [value, ...rest].join("\n"));
  } catch {
    // Remembering the number is only a convenience.
  }
}

class RejectedText extends Error {}

async function postJson(url: string, body: unknown) {
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = (await response.json().catch(() => ({}))) as Record<string, unknown>;
  if (!response.ok && data.code === "SMS_REJECTED_11") {
    throw new RejectedText(String(data.warning ?? data.error ?? "کد ۱۱، ارسال متنی رد شد."));
  }
  if (!response.ok) throw new Error(String(data.error ?? "درخواست انجام نشد."));
  return data;
}

export default function TodaySmsList({
  targets,
  dismissed,
  unavailableReason,
  recordView,
}: {
  targets: TodayTarget[];
  dismissed: DismissedCustomer[];
  unavailableReason: string | null;
  recordView: ((visibleIds: string[]) => Promise<"saved" | "stale" | "error">) | null;
}) {
  const router = useRouter();
  const [refreshing, startRefresh] = useTransition();
  const [savingDismissal, startDismissal] = useTransition();
  const [dismissalResult, setDismissalResult] = useState<Result | null>(null);
  const [contact, setContact] = useState("");
  // Only the user's changes are kept here; customers that arrive after a
  // refresh start from their own defaults.
  const [channelChoice, setChannels] = useState<Record<string, Channel>>({});
  const [textEdits, setTexts] = useState<Record<string, string>>({});
  const [requested, setRequested] = useState<Record<string,boolean>>({});
  const consentKey = (target: TodayTarget) => JSON.stringify([target.customerId,target.phone,target.patternText]);
  const confirmed = (target: TodayTarget) => requested[consentKey(target)] === true;
  const [choices, setChoices] = useState<Record<string, boolean>>({});
  const selected = (target: TodayTarget) =>
    choices[target.customerId] ?? (target.likelihood === "high" && target.kind === "reorder");
  const [sent, setSent] = useState<Set<string>>(() => new Set());
  const [pauseNotice, setPauseNotice] = useState("");
  const [historyWarning, setHistoryWarning] = useState<string | null>(null);
  const [viewWarning, setViewWarning] = useState(false);
  const [results, setResults] = useState<Record<string, Result>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [ai, setAi] = useState<Record<string, AiSuggestion[] | "loading" | string>>({});
  // One request id per customer until it succeeds, so a retry never sends twice.
  const requestIds = useRef<Record<string, string>>({});

  useEffect(() => {
    // localStorage is only readable after mount.
    setContact(readContact());
  }, []);

  useEffect(() => {
    function refreshOnReturn() {
      if (document.visibilityState === "visible") startRefresh(() => router.refresh());
    }

    document.addEventListener("visibilitychange", refreshOnReturn);
    return () => document.removeEventListener("visibilitychange", refreshOnReturn);
  }, [router]);

  // Only a committed list in the visible tab counts. Ranking for the home page,
  // link prefetching and a failed load must never look like an impression.
  useEffect(() => {
    if (!recordView) return;
    const ids = targets.filter(target => !sent.has(target.customerId)).map(target => target.customerId);
    let active = true;
    let started = false;
    let retry: ReturnType<typeof setTimeout>;
    async function record() {
      if (!active || started || document.visibilityState !== "visible") return;
      started = true;
      const state = await recordView!(ids).catch(() => "error");
      if (!active) return;
      if (state === "stale") {
        startRefresh(() => router.refresh());
        return;
      }
      setViewWarning(state !== "saved");
      if (state === "error") {
        started = false;
        retry = setTimeout(record, 30_000);
      }
    }
    void record();
    document.addEventListener("visibilitychange", record);
    return () => {
      active = false;
      clearTimeout(retry);
      document.removeEventListener("visibilitychange", record);
    };
  }, [recordView, targets, sent, router]);

  const channelOf = (target: TodayTarget): Channel =>
    // A customer who stopped buying gets the personal "we miss you" text;
    // the reorder pattern ("time to reorder") fits the ones who are due.
    target.patternAllowed ? channelChoice[target.customerId] ?? (target.kind === "winback" ? "text" : "pattern") : "text";
  const textOf = (target: TodayTarget) => textEdits[target.customerId] ?? target.draft;
  // Hide immediately while the server recalculates and fills the open slots.
  const visible = targets.filter((target) => !sent.has(target.customerId));
  const refreshButton = (
    <button
      type="button"
      className={styles.secondary}
      disabled={Boolean(busy) || refreshing}
      onClick={() => startRefresh(() => router.refresh())}
    >
      {refreshing ? "در حال به‌روزرسانی…" : "به‌روزرسانی فهرست"}
    </button>
  );
  const sendFeedback = (
    <>
      {sent.size > 0 && <p className={styles.sentNote} role="status">{number.format(sent.size)} پیامک در این صفحه به سرویس ارسال شد.</p>}
      {pauseNotice && <p className={styles.error} role="alert">{pauseNotice}{" "}
        <Link href="/sms?view=code11&range=today">بررسی پیام‌های ارسال‌نشده</Link>
      </p>}
      {historyWarning && <p className={styles.error} role="alert">{historyWarning}</p>}
      {viewWarning && <p className={styles.error} role="status">ثبت این نمایش برای گزارش دقت هنوز تأیید نشده است. دوباره تلاش می‌شود.</p>}
    </>
  );

  function changeDismissal(id: string, name: string, choice: DismissalChoice) {
    setDismissalResult(null);
    startDismissal(async () => {
      try {
        const { error } = await setDailySmsDismissal(id, choice);
        if (error) {
          setDismissalResult({ ok: false, text: error });
        } else {
          const text = choice === "restore" ? `${name} دوباره می‌تواند در پیشنهادها بیاید.` : `${name} از پیشنهادهای پیامک کنار گذاشته شد.`;
          setDismissalResult({ ok: true, text });
        }
      } catch {
        setDismissalResult({ ok: false, text: "ذخیرهٔ تغییر تأیید نشد. فهرست را به‌روز کنید." });
      }
    });
  }

  const dismissalControls = (
    <>
      {savingDismissal && <p className={styles.hint} role="status">در حال به‌روزرسانی پیشنهادها…</p>}
      {dismissalResult && <p className={dismissalResult.ok ? styles.ok : styles.error} role="status">{dismissalResult.text}</p>}
      {dismissed.length > 0 && (
        <details className={styles.hiddenList}>
          <summary>کنارگذاشته‌های شما ({number.format(dismissed.length)})</summary>
          <ul>
            {dismissed.map(customer => (
              <li key={customer.id}>
                <span>{customer.name} · {customer.daily_sms_hidden_through === "infinity"
                  ? "تا بازگرداندن دستی"
                  : "تا پایان " + hiddenDate.format(new Date(customer.daily_sms_hidden_through))}</span>
                <button type="button" className={styles.secondary} disabled={savingDismissal || Boolean(busy)}
                  onClick={() => changeDismissal(customer.id, customer.name, "restore")}>بازگرداندن</button>
              </li>
            ))}
          </ul>
        </details>
      )}
    </>
  );

  if (!visible.length) {
    return (
      <div className={styles.wrap}>
        {sendFeedback}
        {dismissalControls}
        <div className={styles.empty}>
          <h3>{unavailableReason ? "فهرست پیامک در دسترس نیست" : "پیشنهاد دیگری برای پیامک وجود ندارد"}</h3>
          {unavailableReason && <p className={styles.error} role="alert">{unavailableReason}</p>}
          {refreshButton}
        </div>
      </div>
    );
  }

  const finalText = (target: TodayTarget) => textOf(target).replaceAll("{contact}", contact.trim());

  async function send(target: TodayTarget): Promise<boolean | "refused"> {
    const channel = channelOf(target);
    if (!contact.trim()) {
      setResults((current) => ({
        ...current,
        [target.customerId]: { ok: false, text: "اول شماره تماس شرکت را بالای صفحه وارد کنید." },
      }));
      return false;
    }
    requestIds.current[target.customerId] ??= crypto.randomUUID();
    try {
      let reply;
      if (channel === "pattern") {
        reply = await postJson("/api/sms/pattern", {
          pattern: "followup",
          requested: confirmed(target), preview: target.patternText,
          customerId: target.customerId,
          fromDailyList: true,
          expectedMobile: target.phone,
          values: { name: target.greeting.slice(0, 40), contact: contact.trim() },
          clientRequestId: requestIds.current[target.customerId],
        });
      } else {
        const text = finalText(target).trim();
        if (!text) throw new Error("متن پیامک خالی است.");
        reply = await postJson("/api/sms/send", {
          customerId: target.customerId,
          fromDailyList: true,
          expectedMobile: target.phone,
          text,
          source: "customer",
          marketing: true,
          scheduleFollowup: false,
          clientRequestId: requestIds.current[target.customerId],
        });
      }
      if (reply.success !== true) throw new Error("پذیرش پیامک از سمت سرویس تأیید نشد.");
      if (typeof reply.warning === "string") setHistoryWarning(reply.warning);
      delete requestIds.current[target.customerId];
      setSent((current) => new Set(current).add(target.customerId));
      return true;
    } catch (error) {
      if (error instanceof RejectedText) {
        setPauseNotice(`${target.name}، ${error.message}`);
        setChoices(current => ({ ...current, [target.customerId]: false }));
        return "refused";
      }
      setResults((current) => ({
        ...current,
        [target.customerId]: { ok: false, text: error instanceof Error ? error.message : "ارسال انجام نشد." },
      }));
      return false;
    }
  }

  async function sendOne(target: TodayTarget) {
    setBusy(target.customerId);
    const ok = await send(target);
    setBusy(null);
    if (ok !== false) router.refresh();
  }

  async function sendSelected() {
    if (visible.some(t=>selected(t) && channelOf(t)==="pattern" && !confirmed(t))) {
      setPauseNotice("برای هر یادآوری انتخاب‌شده، درخواست مشتری را تأیید کنید یا تیک آن مشتری را بردارید. هنوز پیامی ارسال نشد.");
      return;
    }
    setBusy("all");
    const { refresh, remaining } = await sendDailyQueue(visible.filter(selected), send);
    if (remaining) setPauseNotice(note => `${note} ارسال گروهی متوقف شد. برای ${number.format(remaining)} نفر بعدی درخواستی ثبت نشد.`);
    setBusy(null);
    if (refresh) router.refresh();
  }

  async function suggest(target: TodayTarget) {
    setAi((current) => ({ ...current, [target.customerId]: "loading" }));
    try {
      const data = await postJson("/api/sms/suggest", {
        mode: "customer",
        customerId: target.customerId,
        purpose: aiPurpose[target.kind] ?? "general",
        brief: `دلیل پیام: ${target.reasons.join("؛ ")}`,
      });
      const suggestions = (data.suggestions as AiSuggestion[] | undefined) ?? [];
      setAi((current) => ({ ...current, [target.customerId]: suggestions }));
    } catch (error) {
      setAi((current) => ({
        ...current,
        [target.customerId]: error instanceof Error ? error.message : "پیشنهاد آماده نشد.",
      }));
    }
  }

  const pendingSelected = visible.filter(selected).length;

  return (
    <div className={styles.wrap}>
      <div className={styles.toolbar}>
        <label>
          شماره تماس شرکت در پیامک
          <input
            value={contact}
            dir="ltr"
            maxLength={20}
            placeholder="0912…"
            onChange={(event) => {
              setContact(event.target.value);
              saveContact(event.target.value);
            }}
          />
        </label>
        {refreshButton}
        <button type="button" className={styles.primary} disabled={savingDismissal || Boolean(busy) || !pendingSelected} onClick={sendSelected}>
          {busy === "all" ? "در حال ارسال…" : `ارسال برای ${number.format(pendingSelected)} نفر انتخاب‌شده`}
        </button>
      </div>

      <p className={styles.hint}>
        اولویت زیاد فقط پیشنهاد برنامه است. برای هر یادآوری، درخواست مشتری را جداگانه تأیید کنید. تحویل را در تاریخچه ببینید.
      </p>
      {sendFeedback}
      {dismissalControls}

      {visible.map((target) => {
        const channel = channelOf(target);
        const result = results[target.customerId];
        const suggestions = ai[target.customerId];
        return (
          <article id={`target-${target.customerId}`} style={{scrollMarginTop: 140}} key={target.customerId} className={`${styles.card} ${result?.ok ? styles.done : ""}`}>
            <div className={styles.head}>
              <label className={styles.pick}>
                <input
                  type="checkbox"
                  checked={selected(target)}
                  disabled={Boolean(busy)}
                  onChange={(event) => {
                    const checked = event.target.checked;
                    setChoices(current => ({...current, [target.customerId]:checked}));
                  }}
                />
                <Link href={`/customers/${target.customerId}`}>
                  <b>{target.name}</b>
                </Link>
              </label>
              {target.likelihood && (
                <span className={`${styles.likelihood} ${styles[target.likelihood]}`}>
                  اولویت خرید مجدد {likelihoodLabels[target.likelihood]}
                </span>
              )}
              <span className={styles.kind}>{target.kindLabel}</span>
              <span className={styles.score}>امتیاز فروش {number.format(target.score)}</span>
            </div>

            <details className={styles.dismissMenu}>
              <summary>کنار گذاشتن از پیشنهادها</summary>
              <div className={styles.actions}>
                {dismissalChoices.map(({ value, label }) => (
                  <button key={value} type="button" className={styles.secondary} disabled={savingDismissal || Boolean(busy)}
                    onClick={() => changeDismissal(target.customerId, target.name, value)}>{label}</button>
                ))}
              </div>
            </details>

            <ul className={styles.reasons}>
              {target.reasons.map((reason) => (
                <li key={reason}>{reason}</li>
              ))}
            </ul>
            {target.note ? <p className={styles.note}>{target.note}</p> : null}

            {target.patternAllowed ? (
              <div className={styles.channels}>
                <label>
                  <input
                    type="radio"
                    checked={channel === "pattern"}
                    onChange={() => setChannels((current) => ({ ...current, [target.customerId]: "pattern" }))}
                  />
                  الگوی «یادآوری سفارش مجدد» · فقط به درخواست مشتری
                </label>
                <label>
                  <input
                    type="radio"
                    checked={channel === "text"}
                    onChange={() => setChannels((current) => ({ ...current, [target.customerId]: "text" }))}
                  />
                  متن شخصی (خط ۵۰۰۰؛ به شماره‌هایی که تبلیغات را بسته‌اند نمی‌رسد)
                </label>
              </div>
            ) : null}

            {channel === "pattern" ? (
              <>
                <p className={styles.preview}>{target.patternText.replace("{0}", () => target.greeting.slice(0, 40)).replace("{1}", () => contact.trim() || "…")}</p>
                <label className={styles.pick}>
                  <input type="checkbox" checked={confirmed(target)} disabled={!!busy}
                    onChange={event => {
                      const checked = event.target.checked;
                      setRequested(old => ({...old, [consentKey(target)]:checked}));
                      setPauseNotice("");
                    }} />
                  مشتری برای این شماره یادآوری خواسته و موعد آن رسیده است.
                </label>
              </>
            ) : (
              <>
                <textarea
                  className={styles.text}
                  value={textOf(target)}
                  maxLength={600}
                  rows={3}
                  onChange={(event) => setTexts((current) => ({ ...current, [target.customerId]: event.target.value }))}
                />
                <small className={styles.hint}>
                  «{"{contact}"}» با شماره شرکت جایگزین می‌شود و «لغو۱۱» خودکار به آخر پیامک اضافه می‌شود.
                </small>
                {Array.isArray(suggestions) ? (
                  <div className={styles.suggestions}>
                    {suggestions.map((suggestion) => (
                      <button
                        key={suggestion.text}
                        type="button"
                        onClick={() => setTexts((current) => ({ ...current, [target.customerId]: suggestion.text }))}
                      >
                        <b>{suggestion.title}</b>
                        {suggestion.text}
                      </button>
                    ))}
                  </div>
                ) : typeof suggestions === "string" && suggestions !== "loading" ? (
                  <p className={styles.error}>{suggestions}</p>
                ) : null}
              </>
            )}

            <div className={styles.actions}>
              <Link className={styles.secondary} href={`/customers/${target.customerId}#followup-form`}>
                ثبت نتیجه و تاریخ پیگیری
              </Link>
              {channel === "text" ? (
                <button
                  type="button"
                  className={styles.secondary}
                  disabled={suggestions === "loading" || Boolean(result?.ok)}
                  onClick={() => suggest(target)}
                >
                  {suggestions === "loading" ? "در حال نوشتن…" : "متن با هوش مصنوعی"}
                </button>
              ) : null}
              <button
                type="button"
                className={styles.primary}
                disabled={savingDismissal || Boolean(busy) || Boolean(result?.ok) || (channel==="pattern" && !confirmed(target))}
                onClick={() => sendOne(target)}
              >
                {busy === target.customerId ? "در حال ارسال…" : `ارسال به ${target.phone ?? ""}`}
              </button>
              {result ? <span className={result.ok ? styles.ok : styles.error}>{result.text}</span> : null}
            </div>
          </article>
        );
      })}
    </div>
  );
}
