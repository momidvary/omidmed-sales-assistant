import { normalizeIranMobile } from "@/lib/sms/melipayamak";

export const MAX_IMPORT_ROWS = 500;

export type ProspectRow = { name: string; mobile: string; city: string | null; source: string | null };
export type ParsedImport = { rows: ProspectRow[]; invalid: number[]; repeated: number };

/**
 * Reads rows copied from Excel (tab-separated) or typed with commas:
 * name, mobile, city or province, source (page link, Instagram, نظام پزشکی).
 * A header row and blank lines are skipped. Rows without a valid Iranian
 * mobile are reported by line number; a mobile repeated in the paste is kept once.
 */
export function parseProspectPaste(text: string): ParsedImport {
  const rows: ProspectRow[] = [];
  const invalid: number[] = [];
  const seen = new Set<string>();
  let repeated = 0;
  text.split(/\r?\n/).forEach((line, index) => {
    if (!line.trim()) return;
    const cells = (line.includes("\t") ? line.split("\t") : line.split(/[,،]/)).map(cell => cell.trim());
    const mobileAt = cells.findIndex(cell => normalizeIranMobile(cell));
    if (mobileAt < 0) {
      if (index === 0 && /نام|موبایل|name|mobile/i.test(line)) return;
      invalid.push(index + 1);
      return;
    }
    const mobile = normalizeIranMobile(cells[mobileAt])!;
    const rest = cells.filter((_, at) => at !== mobileAt);
    const name = rest[0]?.slice(0, 180);
    if (!name) { invalid.push(index + 1); return; }
    if (seen.has(mobile)) { repeated += 1; return; }
    seen.add(mobile);
    rows.push({ name, mobile, city: rest[1]?.slice(0, 100) || null, source: rest.slice(2).join(" ").slice(0, 180) || null });
  });
  return { rows, invalid, repeated };
}
