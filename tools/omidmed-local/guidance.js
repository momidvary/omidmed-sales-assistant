// Shared by the offline Chrome popup and the seller desk. All amounts are tomans.
export const freeAbove = 20_000_000;
const fa = (n) => n.toLocaleString("fa-IR");

export function freight(raw) {
  const clean = raw
    .trim()
    .replace(/[۰-۹]/g, (c) => String(c.charCodeAt(0) - 1776))
    .replace(/[٠-٩]/g, (c) => String(c.charCodeAt(0) - 1632));
  if (!clean) return null;
  if (!/^(?:[0-9]+|[0-9]{1,3}(?:[,٬ ][0-9]{3})+)$/.test(clean)) return null;
  const total = Number(clean.replace(/[,٬ ]/g, ""));
  if (!Number.isSafeInteger(total) || total <= 0) return null;
  const free = total > freeAbove;
  const remaining = Math.max(0, freeAbove + 1 - total);
  const message = free
    ? "با جمع خرید " +
      fa(total) +
      " تومان، هزینهٔ حمل این سفارش با امیدمد است. برای کدام شهر ارسال کنیم؟"
    : "ارسال برای خرید بیشتر از ۲۰ میلیون تومان رایگان است. با جمع فعلی " +
      fa(total) +
      " تومان، هزینهٔ حمل جداست. شهرتان را می‌فرمایید تا کرایه را بررسی کنم؟";
  return {
    free,
    remaining,
    message,
    hint: free
      ? "مشمول ارسال رایگان"
      : "تا ارسال رایگان حداقل " + fa(remaining) + " تومان مانده است.",
  };
}

export function qualityQuestion(product) {
  const name = product.replace(/ي/g, "ی").replace(/ك/g, "ک");
  if (/الکترود|چسبی/.test(name))
    return "برای انتخاب الکترود، بیشتر دربارهٔ چسبندگی سؤال دارید یا ابعاد و سازگاری با دستگاه؟";
  if (/پد/.test(name))
    return "برای اینکه دربارهٔ کیفیت پد دقیق‌تر راهنمایی‌تان کنم، بیشتر نگران جنس روکش هستید، دوخت لبه‌ها یا دوام در استفاده؟";
  if (/ملحفه|ملافه/.test(name))
    return "برای انتخاب ملحفه، گرماژ و ضخامت برایتان مهم‌تر است یا ابعاد و بسته‌بندی تکی؟";
  return "کدام ویژگی محصول برایتان مهم‌تر است؟ اگر قبلاً مشکلی داشتید، بفرمایید چه بوده تا دقیق‌تر راهنمایی‌تان کنم.";
}
