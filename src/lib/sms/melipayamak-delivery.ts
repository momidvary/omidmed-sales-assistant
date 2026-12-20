import { validReceipt } from "./receipt";
type ProviderJson = Record<string, unknown>;

function statusText(value: unknown) {
  return value == null ? "" : String(value).trim();
}

// Melipayamak delivery codes: 1 reached the handset, 2 did not reach the
// handset, 16 did not reach the operator, 35 recipient is on the blacklist.
const DELIVERED_CODES = new Set(["1"]);
const UNDELIVERED_CODES = new Set(["2", "16", "35", "300", "500"]);
const codeLabels: Record<string, string> = {
  "0": "ارسال به مخابرات", "1": "رسیده به گوشی", "2": "نرسیده به گوشی",
  "3": "خطای مخابراتی", "5": "خطای نامشخص", "8": "رسیده به مخابرات",
  "16": "نرسیده به مخابرات", "35": "دریافت تبلیغات مسدود است",
  "100": "نامشخص", "200": "ارسال شده", "300": "فیلتر شده",
  "400": "در صف ارسال", "500": "عدم پذیرش",
};

export function classifyDelivery(label: string, code: string | null = null) {
  if (code && DELIVERED_CODES.has(code)) return "delivered" as const;
  if (code && UNDELIVERED_CODES.has(code)) return "undelivered" as const;
  if (code) return "accepted" as const;

  const compact = label.replace(/[\s\u200c]+/g, "");

  if (
    /ارسالنشده|تحویلنشده|نرسیده|ناموفق|ردشده|مسدود|بلک.?لیست|لیستسیاه|فیلترشده|عدمپذیرش/.test(
      compact,
    )
  ) {
    return "undelivered" as const;
  }

  if (/^(تحویلشده(بهگوشی)?|بهگوشیرسیده|رسیدهبهگوشی)(است)?[.]?$/.test(compact)) {
    return "delivered" as const;
  }

  return "accepted" as const;
}

// GetDeliveries2 takes a single recID. The caller obtains it from a
// team-scoped saved message, never from an arbitrary number in the request.
export async function checkSingleDelivery(recId: string, timeoutMs = 12000) {
  if (!validReceipt(recId)) throw new Error("شناسهٔ پیگیری معتبر نیست.");
  const response = await fetch("https://rest.payamak-panel.com/api/SendSMS/GetDeliveries2", {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({ recID: recId }),
    signal: AbortSignal.timeout(timeoutMs),
    cache: "no-store",
    redirect: "error",
  });
  if (!response.ok) throw new Error("پاسخی از سامانهٔ گزارش تحویل دریافت نشد.");
  const data = await response.json() as ProviderJson;
  const code = statusText(data?.Value);
  if (String(data?.RetStatus) !== "1" || !/^\d+$/.test(code)) {
    throw new Error("ملی پیامک برای این شناسه گزارش معتبری نداد.");
  }
  const label = codeLabels[code] ?? "وضعیت تحویل مشخص نیست";
  return { recId, label, code, deliveryStatus: classifyDelivery(label, code) };
}

export async function checkMeliPayamakDelivery(recIds: string[]) {
  const token = process.env.MELIPAYAMAK_API_TOKEN?.trim();

  if (!token) {
    throw new Error("توکن ملی پیامک (MELIPAYAMAK_API_TOKEN) در تنظیمات Vercel تعریف نشده است.");
  }

  const uniqueRecIds = Array.from(
    new Set(recIds.map((value) => String(value).trim()).filter(Boolean)),
  );

  if (!uniqueRecIds.length || uniqueRecIds.length > 100) {
    throw new Error("برای هر بررسی تحویل باید بین ۱ تا ۱۰۰ شناسه ارسال شود.");
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 30_000);

  try {
    const response = await fetch(
      `https://console.melipayamak.com/api/receive/status/${encodeURIComponent(token)}`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json; charset=utf-8",
          Accept: "application/json",
        },
        body: JSON.stringify({ recIds: uniqueRecIds }),
        cache: "no-store",
        signal: controller.signal,
      },
    );

    const raw = await response.text();
    let json: ProviderJson = {};

    try {
      json = raw ? (JSON.parse(raw) as ProviderJson) : {};
    } catch {
      json = { status: raw || `HTTP ${response.status}` };
    }

    if (!response.ok) {
      throw new Error(
        statusText(json.status) ||
          `خطای بررسی تحویل ملی پیامک؛ کد HTTP ${response.status}`,
      );
    }

    const labels = Array.isArray(json.results) ? json.results : [];
    const codes = Array.isArray(json.resultsAsCode)
      ? json.resultsAsCode
      : [];
    // Never apply a request-level message or a misaligned partial array
    // as proof of delivery for any recipient.
    if ((!labels.length && !codes.length) ||
        (labels.length && labels.length !== uniqueRecIds.length) ||
        (codes.length && codes.length !== uniqueRecIds.length)) {
      throw new Error("گزارش گروهی ناقص است. از استعلام تکی همان پیام استفاده کنید.");
    }

    return uniqueRecIds.map((recId, index) => {
      const code = statusText(codes[index]) || null;
      const label = (code && codeLabels[code]) || statusText(labels[index]);

      return {
        recId,
        label: label || "وضعیت تحویل هنوز مشخص نشده است.",
        code,
        deliveryStatus: classifyDelivery(label, code),
      };
    });
  } catch (error) {
    if (error instanceof Error && error.name === "AbortError") {
      throw new Error("بررسی وضعیت ملی پیامک بیش از ۳۰ ثانیه طول کشید.");
    }

    throw error;
  } finally {
    clearTimeout(timeout);
  }
}
