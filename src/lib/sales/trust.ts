import { persianLetters } from "../search/normalize";
import { isServiceLine } from "../products/service-lines";
import { privateItem } from "../sms/patterns";

export type Product = { article_code: string; product_name: string };
export type Grant = Product & {
  id: string;
  city: string;
  public_label: string;
  consent_via: string;
  granted_at: string;
};
export const methods = {
  whatsapp: "واتساپ",
  bale: "بله",
  eitaa: "ایتا",
  rubika: "روبیکا",
  instagram: "اینستاگرام",
  sms: "پیامک",
  phone: "تلفن",
  in_person: "حضوری",
  written: "کتبی",
};
export function safeName(s: string) {
  return (
    /^[آابپتثجچحخدذرزژسشصضطظعغفقکگلمنوهیيكىئؤءأإۀة‌ ]{2,70}$/.test(s) &&
    s.replace(/[ ‌]/g, "").length >= 2
  );
}
export function knownCity(raw: string | null) {
  const city = persianLetters(raw ?? "").trim();
  return safeName(city) &&
    city.length <= 60 &&
    !/^(?:نامشخص|ناشناخته|نامعلوم|سایر|ندارد|ایران|بدون شهر|تعیین نشده)$/.test(
      city,
    )
    ? city
    : "";
}
export function eligibleProduct(p: Product) {
  const n = persianLetters(p.product_name || "").trim();
  return (
    !!p.article_code &&
    n.length <= 120 &&
    /پد|الکترود|ملحفه|ملافه|نیدل|کیف|استرپ/.test(n) &&
    !/[\n\r@]|https?:|[0-9۰-۹٠-٩]{9}/.test(n) &&
    !privateItem(n) &&
    !isServiceLine(n)
  );
}
export function catalog(items: Product[]) {
  const unique = new Map<string, Product | null>();
  for (const p of items) {
    if (
      unique.has(p.article_code) &&
      unique.get(p.article_code)?.product_name !== p.product_name
    ) {
      unique.set(p.article_code, null);
      continue;
    }
    unique.set(
      p.article_code,
      eligibleProduct(p)
        ? { article_code: p.article_code, product_name: p.product_name }
        : null,
    );
  }
  return [...unique.values()]
    .filter((p): p is Product => !!p)
    .sort((a, b) => a.product_name.localeCompare(b.product_name, "fa"));
}
export function introduction(
  label: string | null,
  city: string,
  product: Product,
) {
  if (
    !label ||
    !safeName(label) ||
    !knownCity(city) ||
    !eligibleProduct(product)
  )
    return "";
  return `با اجازهٔ «${label}» خدمتتان می‌گویم که ایشان در ${knownCity(city)} همین مدل «${persianLetters(product.product_name)}» را از امیدمد خریده‌اند. اگر مایلید، می‌توانید دربارهٔ تجربه‌شان از خودشان بپرسید.`;
}
