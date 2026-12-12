// Reads a bank transaction SMS forwarded from the owner's phone. Pure: no
// database here, so it is unit-testable.
//
// Banks word their SMS differently, so this looks for the parts every
// transaction SMS has rather than one fixed layout:
// - a signed amount ("+168.000.000", "-2,500,000", "واریز: 1,000,000");
// - the balance after it ("م:4.031.891.230", "مانده: ...");
// - a Jalali date and usually a time ("1405/09/18-18:58");
// - usually an account number on its own line.
// Amounts are rial, as the banks print them (the app shows toman).
//
// Verified layout (Melal):
//   ملل / پایا / 038510972000082179 / +168.000.000 / م:4.031.891.230 / 1405/09/18-18:58

import { jalaliToGregorian } from "@/lib/jalali";

export type BankKey = "melal" | "mellat" | "resalat" | "mehr" | "unknown";

export const BANK_LABELS: Record<BankKey, string> = {
  melal: "ملل",
  mellat: "ملت",
  resalat: "رسالت",
  mehr: "مهر ایران",
  unknown: "بانک",
};

export type ParsedBankSms = {
  bank: BankKey;
  accountNo: string | null;
  kind: "deposit" | "withdrawal";
  amountRial: number;
  balanceRial: number | null;
  jalaliDate: string;
  gregorianDate: string;
  time: string | null;
  /** پایا، ساتنا، انتقال، خرید… when the SMS names it. */
  channel: string | null;
  isFee: boolean;
};

export type SmsParseResult =
  | { ok: true; sms: ParsedBankSms }
  | { ok: false; reason: "not_bank" | "no_amount" | "no_date" };

const persianDigits = "۰۱۲۳۴۵۶۷۸۹";
const arabicDigits = "٠١٢٣٤٥٦٧٨٩";

/** Latin digits, Persian letters, one kind of minus and colon. */
export function normalizeSmsText(text: string) {
  return text
    .replace(/[۰-۹]/g, (digit) => String(persianDigits.indexOf(digit)))
    .replace(/[٠-٩]/g, (digit) => String(arabicDigits.indexOf(digit)))
    .replace(/[يى]/g, "ی")
    .replace(/ك/g, "ک")
    .replace(/[‌‎‏‪-‮]/g, (char) => (char === "‌" ? " " : ""))
    .replace(/[−–—]/g, "-")
    .replace(/：/g, ":")
    .replace(/\r\n?/g, "\n");
}

/** "4.031.891.230", "4,031,891,230", "4٬031٬891٬230" -> 4031891230. */
function toNumber(value: string) {
  const digits = value.replace(/[.,٬،\s]/g, "");
  if (!/^\d{1,16}$/.test(digits)) return null;
  const number = Number(digits);
  return Number.isSafeInteger(number) ? number : null;
}

const AMOUNT = String.raw`\d{1,3}(?:[.,٬،]\d{3})+|\d{1,16}`;

function detectBank(text: string, sender: string): BankKey {
  const haystack = `${sender}\n${text}`;
  if (/ملل/.test(haystack) || /melal/i.test(sender)) return "melal";
  if (/ملت/.test(haystack) || /mellat/i.test(sender)) return "mellat";
  if (/رسالت/.test(haystack) || /resalat/i.test(sender)) return "resalat";
  if (/مهر\s*ایران|مهرایران|قرض\s*الحسنه\s*مهر/.test(haystack) || /mehr/i.test(sender)) return "mehr";
  return "unknown";
}

function findAmount(lines: string[]): { kind: "deposit" | "withdrawal"; amount: number } | null {
  for (const [index, rawLine] of lines.entries()) {
    // "برداشت" on its own line with the amount on the next one.
    const label = /^(واریز|برداشت)[:]?$/.exec(rawLine.replace(/\s+/g, ""));
    const next = lines[index + 1]?.replace(/\s+/g, "") ?? "";
    const line = label && new RegExp(`^(?:${AMOUNT})(?:ریال)?$`).test(next) ? `${label[1]}:${next}` : rawLine;
    const compact = line.replace(/\s+/g, "");
    if (/^(?:م:|مانده|موجودی)/.test(compact)) continue;

    // "+168.000.000" / "168.000.000+" / "-2,500,000" / "2,500,000-"
    let match = new RegExp(`^([+-])(${AMOUNT})(?:ریال)?$`).exec(compact);
    if (match) {
      const amount = toNumber(match[2]);
      if (amount) return { kind: match[1] === "+" ? "deposit" : "withdrawal", amount };
    }
    match = new RegExp(`^(${AMOUNT})([+-])(?:ریال)?$`).exec(compact);
    if (match) {
      const amount = toNumber(match[1]);
      if (amount) return { kind: match[2] === "+" ? "deposit" : "withdrawal", amount };
    }

    // "انتقال:5,000,000-" / "خرید:-120,000": a label, then a signed amount.
    match = new RegExp(`^[^\\d+-]{1,20}:(?:([+-])(${AMOUNT})|(${AMOUNT})([+-]))(?:ریال)?$`).exec(compact);
    if (match) {
      const sign = match[1] ?? match[4];
      const amount = toNumber(match[2] ?? match[3]);
      if (amount) return { kind: sign === "+" ? "deposit" : "withdrawal", amount };
    }

    // "واریز: 1,000,000" / "برداشت:1,000,000" / "انتقال از ... مبلغ 1,000,000"
    match = new RegExp(`(واریز|برداشت|بستانکار|بدهکار)[^\\d]{0,12}?(${AMOUNT})`).exec(compact);
    if (match) {
      const amount = toNumber(match[2]);
      if (amount) {
        return { kind: /واریز|بستانکار/.test(match[1]) ? "deposit" : "withdrawal", amount };
      }
    }
  }
  return null;
}

const BALANCE_LABEL = /(?:^|\n|\s)(?:م\s*:|مانده\s*:?\s*-?\d|موجودی\s*:?\s*-?\d)/;

function findBalance(text: string) {
  // "م:4.031.891.230" (Melal), "مانده284.647.032" (Mellat), "مانده: ...".
  const match = new RegExp(`(?:^|\\n|\\s)(?:م\\s*:|مانده\\s*:?|موجودی\\s*:?)\\s*(-?)\\s*(${AMOUNT})`).exec(text);
  if (!match) return null;
  const value = toNumber(match[2]);
  return value === null ? null : match[1] ? -value : value;
}

function findDate(text: string) {
  const match = /(?:^|[^\d])(\d{4}|\d{2})\/(\d{1,2})\/(\d{1,2})(?![\d/])/.exec(text);
  if (!match) return null;
  const year = match[1].length === 2 ? 1400 + Number(match[1]) : Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const gregorian = jalaliToGregorian(year, month, day);
  if (!gregorian) return null;
  const pad = (value: number) => String(value).padStart(2, "0");
  return {
    jalali: `${year}/${pad(month)}/${pad(day)}`,
    gregorian: `${gregorian.gy}-${pad(gregorian.gm)}-${pad(gregorian.gd)}`,
  };
}

function findTime(text: string) {
  const match = /(?:^|[^\d:])([01]?\d|2[0-3]):([0-5]\d)(?::([0-5]\d))?(?![\d:])/.exec(text);
  if (!match) return null;
  return `${match[1].padStart(2, "0")}:${match[2]}${match[3] ? `:${match[3]}` : ""}`;
}

/** An account number is a line of 8-26 digits (dashes/dots/stars allowed), not an amount. */
function findAccount(lines: string[]) {
  for (const line of lines) {
    const compact = line.replace(/\s+/g, "").replace(/^(?:حساب|سپرده|ش\.?ح|کارت)[:.]?/, "");
    if (/^[+-]/.test(compact) || /[+-]$/.test(compact)) continue;
    if (/^\d[\d*.-]{6,30}\d$/.test(compact) && !/^\d{1,3}(?:[.,]\d{3})+$/.test(compact)) {
      const value = compact.replace(/[.-]/g, "");
      if (/^[\d*]{8,26}$/.test(value)) return value;
    }
  }
  return null;
}

const CHANNELS = ["پایا", "ساتنا", "پل", "انتقال", "خرید", "کارت به کارت", "برداشت", "واریز", "چک", "کارمزد", "سود"];

function findChannel(lines: string[]) {
  for (const line of lines) {
    const trimmed = line.trim();
    for (const channel of CHANNELS) {
      if (trimmed === channel || trimmed.startsWith(`${channel} `) || trimmed.startsWith(`${channel}:`)) return channel;
    }
  }
  return null;
}

export function parseBankSms(body: string, sender = ""): SmsParseResult {
  const text = normalizeSmsText(body).slice(0, 2000);
  const lines = text.split("\n").map((line) => line.trim()).filter(Boolean);
  const bank = detectBank(text, sender);

  const amount = findAmount(lines);
  const hasBalance = BALANCE_LABEL.test(text);
  if (!amount) return { ok: false, reason: bank === "unknown" && !hasBalance ? "not_bank" : "no_amount" };
  // A signed amount alone is not enough to call it a bank SMS.
  if (bank === "unknown" && !hasBalance) return { ok: false, reason: "not_bank" };

  const date = findDate(text);
  if (!date) return { ok: false, reason: "no_date" };

  const channel = findChannel(lines);
  return {
    ok: true,
    sms: {
      bank,
      accountNo: findAccount(lines),
      kind: amount.kind,
      amountRial: amount.amount,
      balanceRial: findBalance(text),
      jalaliDate: date.jalali,
      gregorianDate: date.gregorian,
      time: findTime(text),
      channel,
      isFee: amount.kind === "withdrawal" && /کارمزد/.test(text),
    },
  };
}

/** Login and payment codes ("رمز پویا", "کد تایید"). */
export function isSecretCode(text: string) {
  return /رمز|پویا|کد\s*(?:تایید|تأیید|فعال)|otp|password/i.test(normalizeSmsText(text));
}

/** Whether an SMS is worth keeping for review when it could not be read. */
export function looksLikeBankSms(body: string, sender = "") {
  const text = normalizeSmsText(body);
  // One-time passwords are never stored.
  if (isSecretCode(text)) return false;
  return detectBank(text, sender) !== "unknown" || BALANCE_LABEL.test(text);
}

/** Same SMS forwarded twice gives the same fingerprint. */
export function smsFingerprint(sms: ParsedBankSms) {
  return [
    "sms",
    sms.bank,
    sms.accountNo ?? "-",
    sms.jalaliDate,
    sms.time ?? "-",
    sms.kind,
    sms.amountRial,
    sms.balanceRial ?? "-",
  ].join("|");
}

/** The description shown on the deposits and withdrawals pages. */
export function smsDescription(sms: ParsedBankSms, accountLabel?: string | null) {
  const account = accountLabel || (sms.accountNo ? `حساب …${sms.accountNo.slice(-4)}` : null);
  const bank = sms.bank === "unknown" ? "پیامک بانک" : `پیامک بانک ${BANK_LABELS[sms.bank]}`;
  return [bank, sms.channel, account].filter(Boolean).join(" · ");
}

/** Forwarders put the SMS text into a JSON template; raw newlines inside a string are repaired. */
export function readForwarderPayload(raw: string): Record<string, unknown> | null {
  for (const candidate of [raw, raw.replace(/\r?\n/g, "\\n")]) {
    try {
      const value = JSON.parse(candidate);
      if (value && typeof value === "object" && !Array.isArray(value)) return value as Record<string, unknown>;
    } catch {
      // try the next form
    }
  }
  return null;
}
