"use server";

import { revalidatePath } from "next/cache";

import { MAX_IMPORT_ROWS, parseProspectPaste } from "@/lib/sales/prospect-import";
import { normalizeIranMobile } from "@/lib/sms/melipayamak";
import { readHistory } from "@/lib/supabase/read-history";
import { createClient } from "@/lib/supabase/server";
import { getTeamContext } from "@/lib/team";

export type ImportResult = {
  status: "idle" | "done" | "error";
  text: string;
  added?: number;
  existing?: number;
  repeated?: number;
  invalid?: number[];
};

export async function importProspects(_previous: ImportResult, formData: FormData): Promise<ImportResult> {
  const raw = formData.get("rows");
  const parsed = parseProspectPaste(typeof raw === "string" ? raw : "");
  if (!parsed.rows.length) {
    return { status: "error", text: "هیچ ردیفی با نام و شمارهٔ موبایل درست پیدا نشد.", invalid: parsed.invalid };
  }
  if (parsed.rows.length > MAX_IMPORT_ROWS) {
    return { status: "error", text: `هر بار حداکثر ${MAX_IMPORT_ROWS.toLocaleString("fa-IR")} ردیف را وارد کنید.` };
  }
  const team = await getTeamContext();
  if (!team) return { status: "error", text: "برای افزودن مشتری دوباره وارد برنامه شوید." };

  const supabase = await createClient();
  const known = await readHistory<{ phone: string | null; normalized_phone: string | null }>((from, to) =>
    supabase.from("customers").select("phone,normalized_phone").order("id").range(from, to));
  if (known.error) return { status: "error", text: "فهرست مشتریان فعلی خوانده نشد. دوباره تلاش کنید." };
  const existingMobiles = new Set(known.rows.flatMap(row =>
    [normalizeIranMobile(row.phone), normalizeIranMobile(row.normalized_phone)].filter(Boolean)));

  const fresh = parsed.rows.filter(row => !existingMobiles.has(row.mobile));
  const stamp = Date.now();
  if (fresh.length) {
    const { error } = await supabase.from("customers").insert(fresh.map((row, index) => ({
      name: row.name,
      phone: row.mobile,
      normalized_phone: row.mobile,
      city: row.city,
      lead_source: row.source,
      status: "prospect",
      lead_stage: "new",
      priority: "normal",
      customer_code: `PROSPECT-${stamp}-${index + 1}`,
    })));
    if (error) return { status: "error", text: "ذخیره انجام نشد و هیچ ردیفی اضافه نشد. دوباره تلاش کنید." };
  }

  revalidatePath("/sales/intro");
  revalidatePath("/customers");
  return {
    status: "done",
    text: `${fresh.length.toLocaleString("fa-IR")} مشتری بالقوهٔ تازه اضافه شد.`,
    added: fresh.length,
    existing: parsed.rows.length - fresh.length,
    repeated: parsed.repeated,
    invalid: parsed.invalid,
  };
}
