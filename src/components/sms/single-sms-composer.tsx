"use client";

import { useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import AiSmsSuggester from "./ai-sms-suggester";
import DeliveryStatusRefresh from "./delivery-status-refresh";
import { hasLink, withoutLinks } from "@/lib/sms/follow-up";
import SmsTextPresets, { type SmsTextPreset } from "./sms-text-presets";
import styles from "./sms.module.css";

type Props = {
  customerId?: string;
  customerName?: string;
  phone?: string | null;
  source?: "manual" | "customer" | "quote" | "campaign" | "accounting" | "prospect_intro";
  campaignId?: string | null;
  campaignMemberId?: string | null;
  opportunityId?: string | null;
  defaultText?: string;
  presets?: readonly SmsTextPreset[];
  compact?: boolean;
};

export default function SingleSmsComposer({
  customerId,
  customerName,
  phone,
  source = "customer",
  campaignId,
  campaignMemberId,
  opportunityId,
  defaultText,
  presets,
  compact = false,
}: Props) {
  const router = useRouter();
  const isIntroduction = source === "prospect_intro";
  const initialText = useMemo(
    () =>
      defaultText ||
      `${customerName || "مشتری گرامی"}، وقت بخیر. برای پیگیری نیاز مجموعه شما به لوازم مصرفی فیزیوتراپی در خدمتتان هستیم. امیدمِد`,
    [customerName, defaultText],
  );

  const defaultAiPurpose =
    source === "quote"
      ? "quote"
      : source === "accounting"
        ? "payment"
        : "reorder";

  const [open, setOpen] = useState(false);
  const [draft, setText] = useState<string | null>(isIntroduction ? null : initialText);
  const text = draft ?? initialText;
  const [manualMobile, setManualMobile] = useState(phone || "");
  const [scheduleFollowup, setScheduleFollowup] = useState(true);
  const [loading, setLoading] = useState(false);
  const [unconfirmed, setUnconfirmed] = useState(false);
  const [message, setMessage] = useState<{
    type: "success" | "error";
    text: string;
    messageId?: string;
  } | null>(null);
  const requestIdRef = useRef<string | null>(null);

  async function send() {
    if (!text.trim()) {
      setMessage({ type: "error", text: "متن پیامک خالی است." });
      return;
    }

    setLoading(true);
    setMessage(null);
    const clientRequestId = requestIdRef.current ?? crypto.randomUUID();
    requestIdRef.current = clientRequestId;

    try {
      const response = await fetch("/api/sms/send", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          customerId,
          mobile: customerId ? undefined : manualMobile,
          text,
          source,
          campaignId,
          campaignMemberId,
          opportunityId,
          scheduleFollowup,
          clientRequestId,
        }),
      });

      const result = (await response.json()) as {
        error?: string;
        success?: boolean;
        recId?: string;
        messageId?: string;
        warning?: string;
        code?: string;
      };

      if (!response.ok || !result.success) {
        if (isIntroduction && (result.code === "PROVIDER_RESULT_UNKNOWN" || result.code === "PROSPECT_ALREADY_CONTACTED" || response.status === 502)) {
          router.refresh();
        }
        if (result.code === "PROVIDER_RESULT_UNKNOWN") setUnconfirmed(true);
        else requestIdRef.current = null;
        throw new Error(result.error || (result.code === "PROVIDER_RESULT_UNKNOWN"
          ? "نتیجهٔ ارسال نامشخص است. دوباره نفرستید." : "ارسال پیامک انجام نشد."));
      }

      requestIdRef.current = null;

      setMessage({
        type: "success",
        messageId: result.recId ? result.messageId : undefined,
        text:
          result.warning ||
          (result.recId
            ? `ملی پیامک درخواست را با شناسهٔ ${result.recId} پذیرفت. تحویل به گوشی هنوز تأیید نشده است.`
            : "شناسهٔ پیگیری نداریم. تحویل نامشخص است. دوباره نفرستید."),
      });
      if (isIntroduction || source === "manual") router.refresh();
    } catch (error) {
      setMessage({
        type: "error",
        text: error instanceof Error ? error.message : "ارسال انجام نشد.",
      });
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className={`${styles.singleWrap} ${compact ? styles.compact : ""}`}>
      <button
        className={styles.openButton}
        type="button"
        onClick={() => setOpen((value) => !value)}
      >
        {open ? "بستن پیامک" : isIntroduction ? "آماده‌سازی پیامک معرفی" : "ارسال پیامک"}
      </button>

      {open ? (
        <div className={styles.composer}>
          {!customerId ? (
            <label>
              شماره موبایل
              <input
                dir="ltr"
                value={manualMobile}
                onChange={(event) => setManualMobile(event.target.value)}
                placeholder="09xxxxxxxxx"
              />
            </label>
          ) : (
            <div className={styles.recipient}>
              گیرنده: <b>{customerName || "مشتری"}</b>
              <span dir="ltr">{phone || "بدون شماره"}</span>
            </div>
          )}

          {customerId && !isIntroduction ? (
            <AiSmsSuggester
              mode="customer"
              customerId={customerId}
              defaultPurpose={defaultAiPurpose}
              onSelect={(suggestedText) => {
                setText(suggestedText);
                setMessage(null);
              }}
            />
          ) : null}

          {presets?.length ? (
            <SmsTextPresets presets={presets} text={text} onSelect={setText} disabled={loading} />
          ) : null}

          <label>
            {isIntroduction ? "متن پیامک این کلینیک" : "متن پیامک"}
            <textarea
              rows={compact ? 4 : 6}
              maxLength={1500}
              value={text}
              onChange={(event) => setText(event.target.value)}
            />
          </label>

          <div className={styles.counter}>
            {new Intl.NumberFormat("fa-IR").format(text.length)} نویسه
          </div>

          {hasLink(text) && <button type="button" className={styles.openButton}
            disabled={loading} onClick={() => setText(withoutLinks(text))}>آماده‌سازی نسخهٔ بدون لینک</button>}
          {isIntroduction ? (
            <p className={styles.counter}>
              عبارت «لغو۱۱» خودکار به آخر پیامک اضافه می‌شود. در صورت مسدود بودن پیامک تبلیغاتی، پیام به گوشی نمی‌رسد.
              {/(https?:\/\/|www\.|wa\.me\/)/i.test(text) && " بعضی خطوط، متن دارای لینک را نمی‌پذیرند."}
            </p>
          ) : customerId ? (
            <label className={styles.checkbox}>
              <input
                type="checkbox"
                checked={scheduleFollowup}
                onChange={(event) => setScheduleFollowup(event.target.checked)}
              />
              سه روز بعد برای پیگیری یادآوری شود
            </label>
          ) : null}

          {message ? (
            <div
              className={
                message.type === "success" ? styles.success : styles.error
              }
            >
              {message.text}
              {!isIntroduction && message.messageId && <DeliveryStatusRefresh messageId={message.messageId} />}
            </div>
          ) : null}

          <button
            className={styles.sendButton}
            type="button"
            disabled={loading || unconfirmed || (isIntroduction && message?.type === "success")}
            onClick={send}
          >
            {loading ? "در حال ارسال..." : "تأیید و ارسال پیامک"}
          </button>
        </div>
      ) : null}
    </div>
  );
}
