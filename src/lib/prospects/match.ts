// Keeps current customers out of the potential-customer lists: by every mobile
// on their file, and by clinic name within the same province.

const GENERIC_WORDS = new Set([
  "کلینیک", "فیزیوتراپی", "فیزیو", "تراپی", "مرکز", "مطب", "دکتر", "دکترای", "دکتری", "خانم", "اقای", "اقا",
  "توانبخشی", "درمانگاه", "و", "طب", "فیزیکی", "کاردرمانی", "تخصصی", "فوق", "مجموعه", "خدمات", "در", "منزل",
]);

function latinDigits(value: string) {
  return value
    .replace(/[۰-۹]/g, digit => String("۰۱۲۳۴۵۶۷۸۹".indexOf(digit)))
    .replace(/[٠-٩]/g, digit => String("٠١٢٣٤٥٦٧٨٩".indexOf(digit)));
}

/** Every Iranian mobile written in a field, e.g. «09171234567 | 0936...» or «+98 917 ...». */
export function mobilesIn(value: string | null | undefined) {
  if (!value) return [];
  const compact = latinDigits(value).replace(/[\s\-–.()‌]+/g, "");
  return [...compact.matchAll(/(?:\+?98|0098|0)?(9\d{9})(?!\d)/g)].map(match => `0${match[1]}`);
}

/** A clinic name without titles and generic words: «کلینیک فیزیوتراپی خادم‌الحسینی» → «خادمالحسینی». */
export function coreName(value: string | null | undefined) {
  if (!value) return "";
  const words = value
    .replace(/[يى]/g, "ی").replace(/ك/g, "ک").replace(/[آأإ]/g, "ا").replace(/[ۀة]/g, "ه").replace(/ئ/g, "ی")
    .replace(/[‌ـ]/g, "")
    .replace(/[^ء-يپچژکگیa-zA-Z]+/g, " ")
    .toLowerCase().split(" ").filter(word => word && !GENERIC_WORDS.has(word));
  const core = words.join("");
  return core.length >= 3 ? core : "";
}

type CustomerLike = { name: string | null; phone: string | null; normalized_phone?: string | null; province_resolved?: string | null };

/** Builds a check that says whether a clinic is already one of our customers. */
export function currentCustomerMatcher(customers: CustomerLike[]) {
  const mobiles = new Set<string>();
  const names = new Set<string>();
  for (const customer of customers) {
    for (const mobile of [...mobilesIn(customer.phone), ...mobilesIn(customer.normalized_phone)]) mobiles.add(mobile);
    const core = coreName(customer.name);
    if (core && customer.province_resolved) names.add(`${customer.province_resolved}|${core}`);
  }
  return (prospect: { name: string | null; mobiles: string[]; province: string | null }) =>
    prospect.mobiles.some(mobile => mobiles.has(mobile)) ||
    Boolean(prospect.province && names.has(`${prospect.province}|${coreName(prospect.name)}`));
}
