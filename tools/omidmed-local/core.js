const services = {
  "web.whatsapp.com": "واتساپ",
  "web.bale.ai": "بله",
  "web.eitaa.com": "ایتا",
  "web.rubika.ir": "روبیکا",
};
function service(url) {
  try {
    const u = new URL(url);
    return u.protocol === "https:" ? services[u.hostname] : null;
  } catch {
    return null;
  }
}
function redact(value) {
  const latin = String(value).replace(/[۰-۹٠-٩]/g, (d) =>
    String(d.charCodeAt(0) - (d.charCodeAt(0) > 1750 ? 1776 : 1632)),
  );
  return latin
    .replace(
      /(?:https?:\/\/|www\.|wa\.me\/)\S+|\S+@\S+|@[a-zA-Z0-9_]+/gi,
      "[نشانی]",
    )
    .replace(/(?:\+?\d[ \u200c\-()]*){7,}/g, "[شماره] ")
    .replace(
      /(?:آدرس|کد پستی|کدپستی|رمز|کد تایید|کد تأیید|شماره کارت)[^\n]*/g,
      "[خصوصی]",
    )
    .trim()
    .slice(0, 800);
}
function tokens(s) {
  return new Set(
    s
      .replace(/ي/g, "ی")
      .replace(/ك/g, "ک")
      .replace(/[^آ-یa-zA-Z]+/gu, " ")
      .split(/\s+/)
      .filter(
        (x) =>
          x.length > 1 &&
          ![
            "سلام",
            "شما",
            "برای",
            "لطفا",
            "چنده",
            "میشه",
            "خسته",
            "نباشید",
            "خصوصی",
            "شماره",
            "نشانی",
          ].includes(x),
      ),
  );
}
function similar(q, rows) {
  const words = tokens(q);
  if (!words.size) return [];
  return rows
    .filter((x) => x.approved && x.reply && x.question && x.result !== "lost")
    .map((x) => {
      const ref = tokens(x.question);
      const matches = [...words].filter((t) => ref.has(t)).length;
      return {
        x,
        score:
          matches / Math.max(1, words.size + ref.size - matches) +
          (matches && x.result === "won" ? 0.1 : 0),
      };
    })
    .filter((r) => r.score >= 0.25)
    .sort((a, b) => b.score - a.score)
    .slice(0, 3)
    .map((r) => r.x);
}

globalThis.omidmedLocal = { service, redact, similar, mobileOf };

function mobileOf(value) {
  return value
    .trim()
    .replace(/[۰-۹٠-٩]/g, (d) =>
      String(d.charCodeAt(0) - (d.charCodeAt(0) > 1750 ? 1776 : 1632)),
    )
    .replace(/[ ()\u200e\u200f\u200c\u00a0-]/g, "")
    .replace(/^(?:0098|\+?98)(?=9)/, "0")
    .replace(/^(9\d{9})$/, "0$1");
}
