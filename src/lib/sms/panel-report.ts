import { isTextRejection11, type SmsReceipt } from "./receipt";
import { normalizeIranMobile, normalizeSender } from "./melipayamak";

export type PanelRequest = Partial<SmsReceipt> & {
  recipient: string;
  message_text: string;
  created_at: string;
  source: string;
};
export type PanelMatch = {
  total: number;
  matched: number;
  intros: number;
  introMatches: number;
  review11: number;
  matched11: number;
};
type Obj = Record<string, unknown>;

function normalizedBody(v: string) {
  return v.replace(/\s+/gu, " ").trim();
}

function stamp(raw: string) {
  const legacy = raw.match(/^\/Date\((\d+)(?:[+-]\d+)?\)\/$/);
  if (legacy) return Number(legacy[1]);
  if (!/^20\d\d-\d\d-\d\d[T ]\d\d:\d\d/.test(raw)) return NaN;
  return Date.parse(
    raw.replace(" ", "T") +
      (/(?:Z|[+-]\d\d:?\d\d)$/i.test(raw) ? "" : "+03:30"),
  );
}

// Only match a unique row on the exact business line, recipient, time and text.
// MsgID is not a delivery receipt. This comparison never updates a message.
export function compareOutbox(
  sent: PanelRequest[],
  records: Obj[],
  line: string,
): PanelMatch {
  const panel = records
    .map((m) => ({
      phone: normalizeIranMobile(String(m.Receiver ?? m.receiver ?? "")),
      sender: normalizeSender(String(m.Sender ?? m.sender ?? "")),
      text: normalizedBody(String(m.Body ?? m.body ?? "")),
      time: stamp(String(m.SendDate ?? m.sendDate ?? "")),
    }))
    .filter(
      (m) => m.phone && m.sender === line && m.text && Number.isFinite(m.time),
    );
  const links = sent.map((s) => {
    const candidates = panel.filter(
      (p) =>
        p.phone === normalizeIranMobile(s.recipient) &&
        Math.abs(p.time - Date.parse(s.created_at)) <= 120000 &&
        p.text === normalizedBody(s.message_text),
    );
    return candidates.length === 1 ? candidates[0] : null;
  });
  const result = { total: sent.length, matched: 0, intros: 0, introMatches: 0, review11: 0, matched11: 0 };
  sent.forEach((s, i) => {
    const intro = s.source === "prospect_intro";
    const code11 = s.request_success === false && isTextRejection11({
      ...s, request_success:false, provider_rec_id:s.provider_rec_id ?? null, delivery_status:s.delivery_status ?? null,
    });
    if (code11) result.review11++;
    if (intro) result.intros++;
    if (links[i] && links.indexOf(links[i]) === links.lastIndexOf(links[i])) {
      result.matched++;
      if (code11) result.matched11++;
      if (intro) result.introMatches++;
    }
  });
  return result;
}

export async function inspectPanel(sent: PanelRequest[]) {
  const username = process.env.MELIPAYAMAK_USERNAME?.trim();
  const password = process.env.MELIPAYAMAK_PANEL_API_KEY?.trim();
  const line = normalizeSender(process.env.MELIPAYAMAK_SENDER);
  if (!username || !password || !line)
    return {
      error: "تنظیمات اتصال مستقیم پنل و خط فرستنده در سرور کامل نیست.",
    };
  async function report(
    op: "GetCredit" | "GetMessages",
    params: Record<string, string>,
  ) {
    const reply = await fetch(
      "https://rest.payamak-panel.com/api/SendSMS/" + op,
      {
        method: "POST",
        body: new URLSearchParams({
          username: username!,
          password: password!,
          ...params,
        }),
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
          Accept: "application/json",
        },
        redirect: "error",
        cache: "no-store",
        signal: AbortSignal.timeout(9000),
      },
    );
    if (!reply.ok) throw new Error();
    return await reply.json();
  }
  try {
    const credit = await report("GetCredit", {});
    const value = String(credit?.Value ?? "").trim();
    if (String(credit?.RetStatus) !== "1" || !/^\d+(?:[.,]\d+)?$/.test(value)) {
      return {
        error:
          "دسترسی مستقیم پنل تأیید نشد. نام کاربری، کلید وب‌سرویس و محدودیت آی‌پی سرور را با پنل تطبیق دهید.",
      };
    }
    const balance = /[1-9]/.test(value)
      ? "پنل موجودی مثبت گزارش کرد. کافی بودن آن برای ارسال تأیید نشده است."
      : "اعتبار پنل صفر است. پیش از ارسال آن را شارژ کنید.";
    const access = `ورود مستقیم تأیید شد. ${balance}`;
    const result = await report("GetMessages", {
      location: "2",
      from: line,
      index: "0",
      count: "100",
    });
    const rows = Array.isArray(result)
      ? result
      : (result?.Data ?? result?.Value ?? result?.Messages);
    if (
      !Array.isArray(rows) ||
      (result?.RetStatus != null && String(result.RetStatus) !== "1")
    )
      return {
        error: `${access} گزارش ارسالی پنل قابل بررسی نبود.`,
      };
    const counts = compareOutbox(sent, rows, line);
    const fa = (n: number) => n.toLocaleString("fa-IR");
    const detail = counts.review11
      ? `از ${fa(counts.review11)} پیام کد ۱۱، ${fa(counts.matched11)} مورد در ارسالی پنل تطبیق داشت. تطبیق فقط ثبت درخواست در پنل را نشان می‌دهد. وضعیت ارسال را در جزئیات گیرنده بررسی کنید. `
      : "";
    return {
      report: `${access} ${detail}از ${fa(counts.total)} درخواست عادی این خط در امروز، ${fa(counts.matched)} تطبیق دقیق یافتیم. از ${fa(counts.intros)} معرفی، ${fa(counts.introMatches)} مورد در گزارش دیده شد. بررسی فقط روی آخرین ${fa(rows.length)} ردیف دریافتی است. نبود تطبیق دلیل قطعی نرسیدن نیست.`,
    };
  } catch {
    return { error: "پاسخ کامل از پنل نرسید. اطلاعات قبلی حفظ شد." };
  }
}
