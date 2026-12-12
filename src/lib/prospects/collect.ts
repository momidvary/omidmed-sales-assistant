import { normalizeIranMobile } from "@/lib/sms/melipayamak";

import { PROVINCE_CITIES } from "./places";

/** One search: a city plus what to look for there. */
export type SearchTarget = { province: string; city: string; focus: SearchFocus };
export type SearchFocus = "clinics" | "therapists" | "rehab";
export type FoundProspect = { name: string; mobile: string; city: string | null; sourceUrl: string };

export const FOCUS_LABEL: Record<SearchFocus, string> = {
  clinics: "کلینیک‌ها و مراکز فیزیوتراپی",
  therapists: "فیزیوتراپیست‌ها و مطب‌های فیزیوتراپی",
  rehab: "مراکز توانبخشی و فیزیوتراپی در منزل",
};

/** Big cities have too many clinics for one search, so they get every focus. */
const BIG_CITIES = new Set([
  "تهران", "مشهد", "اصفهان", "کرج", "شیراز", "تبریز", "قم", "اهواز", "کرمانشاه", "ارومیه", "رشت",
  "زاهدان", "کرمان", "همدان", "یزد", "اردبیل", "بندرعباس", "اراک", "زنجان", "قزوین", "ساری", "گرگان",
]);
const TEHRAN_AREAS = ["شمال تهران", "غرب تهران", "شرق تهران", "مرکز تهران", "جنوب تهران"];

export function allTargets(): SearchTarget[] {
  const targets: SearchTarget[] = [];
  for (const [province, cities] of Object.entries(PROVINCE_CITIES)) {
    for (const city of cities) {
      const places = city === "تهران" ? TEHRAN_AREAS : [city];
      const focuses: SearchFocus[] = BIG_CITIES.has(city) ? ["clinics", "therapists", "rehab"] : ["clinics"];
      for (const place of places) for (const focus of focuses) targets.push({ province, city: place, focus });
    }
  }
  return targets;
}

export const targetKey = (target: { city: string; focus: string }) => `${target.city}|${target.focus}`;

/**
 * Picks the next searches: never-searched places first, provinces where the
 * team has the most customers first, then the capital and bigger cities in
 * list order; already-searched places come back oldest first.
 */
export function pickTargets(
  lastSearched: Map<string, string>,
  customersByProvince: Map<string, number>,
  count: number,
) {
  const order = new Map(Object.keys(PROVINCE_CITIES).map((province, index) => [province, index]));
  return allTargets()
    .map((target, index) => ({ target, index, last: lastSearched.get(targetKey(target)) ?? "" }))
    .sort((a, b) =>
      a.last.localeCompare(b.last) ||
      (customersByProvince.get(b.target.province) ?? 0) - (customersByProvince.get(a.target.province) ?? 0) ||
      (order.get(a.target.province) ?? 0) - (order.get(b.target.province) ?? 0) ||
      a.index - b.index)
    .slice(0, count)
    .map(item => item.target);
}

export function searchInstructions() {
  return [
    "You find physiotherapy businesses in Iran for a supplier of physiotherapy consumables (pads, electrodes, bed sheets).",
    "Search the web in Persian. Good sources: clinic websites, Google Maps style listings, doctor directories",
    "(e.g. bartarinpezeshk, doctoreto, paziresh24, nobat, darmankade), and the medical council (irimc) to find names.",
    "Return ONLY businesses whose Iranian MOBILE number (09xxxxxxxxx) is printed on a public web page you opened.",
    "Never guess, complete or reconstruct a number. Skip landlines. sourceUrl must be the exact page that shows the mobile.",
    "Do not use instagram.com pages as sourceUrl. Return as many distinct businesses as you can find, up to 40.",
  ].join(" ");
}

export function searchInput(target: SearchTarget) {
  return `${FOCUS_LABEL[target.focus]} در ${target.city} (استان ${target.province}) با شمارهٔ موبایل`;
}

export const resultSchema = {
  type: "object",
  additionalProperties: false,
  required: ["prospects"],
  properties: {
    prospects: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["name", "mobile", "city", "sourceUrl"],
        properties: {
          name: { type: "string" },
          mobile: { type: "string" },
          city: { type: "string" },
          sourceUrl: { type: "string" },
        },
      },
    },
  },
} as const;

/** Keeps well-formed rows with a valid mobile and a safe source page, once per mobile. */
export function parseFound(text: string, fallbackCity: string): FoundProspect[] {
  let value: unknown;
  try { value = JSON.parse(text); } catch { return []; }
  const rows = (value as { prospects?: unknown })?.prospects;
  if (!Array.isArray(rows)) return [];
  const seen = new Set<string>();
  const found: FoundProspect[] = [];
  for (const row of rows.slice(0, 60)) {
    if (!row || typeof row !== "object") continue;
    const { name, mobile, city, sourceUrl } = row as Record<string, unknown>;
    const normalized = typeof mobile === "string" ? normalizeIranMobile(mobile) : null;
    const cleanName = typeof name === "string" ? name.trim().slice(0, 180) : "";
    if (!normalized || !cleanName || typeof sourceUrl !== "string" || !isSafeSourceUrl(sourceUrl)) continue;
    if (seen.has(normalized)) continue;
    seen.add(normalized);
    const cleanCity = typeof city === "string" && city.trim() ? city.trim().slice(0, 100) : fallbackCity;
    found.push({ name: cleanName, mobile: normalized, city: cleanCity, sourceUrl: sourceUrl.trim().slice(0, 500) });
  }
  return found;
}

/** Public https pages only: no IP literals, local names, credentials or odd ports. */
export function isSafeSourceUrl(value: string) {
  let url: URL;
  try { url = new URL(value.trim()); } catch { return false; }
  const host = url.hostname.toLowerCase();
  if (url.protocol !== "https:" || url.username || url.password || (url.port && url.port !== "443")) return false;
  if (!host.includes(".") || /^[\d.]+$/.test(host) || host.includes(":")) return false;
  if (/(^|\.)(localhost|local|internal|lan|home|corp)$/.test(host)) return false;
  if (/(^|\.)(instagram\.com|facebook\.com)$/.test(host)) return false;
  return true;
}

/** True when the page text shows this mobile, in any digit style or spacing. */
export function pageShowsMobile(pageText: string, mobile: string) {
  const digits = pageText
    .replace(/[۰-۹]/g, digit => String("۰۱۲۳۴۵۶۷۸۹".indexOf(digit)))
    .replace(/[٠-٩]/g, digit => String("٠١٢٣٤٥٦٧٨٩".indexOf(digit)))
    .replace(/[\s\-–.()‌]+/g, "");
  return digits.includes(mobile.slice(1));
}
