"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { getTeamContext } from "@/lib/team";
import { parseDeskInput } from "@/lib/sales/desk";
import { tehranDateKey } from "@/lib/finance/metrics";

const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

export async function saveDeskResult(form: FormData) {
  const value = (key: string) => String(form.get(key) ?? "").trim();
  const id = value("customer");
  const request = value("request");
  const input = parseDeskInput(
    value("result"),
    value("channel"),
    value("days"),
    value("note"),
  );
  if (
    !input ||
    !uuid.test(id) ||
    !uuid.test(request) ||
    !Number.isFinite(Date.parse(value("version")))
  ) {
    return { error: "نتیجه، روش ارتباط و روز پیگیری را بررسی کنید." };
  }
  const team = await getTeamContext();
  if (!team || team.role === "packer") return { error: "دسترسی فروش ندارید." };
  if (value("today") !== tehranDateKey(new Date()))
    return { error: "روز عوض شده است. صفحه را تازه کنید." };
  const db = await createClient();
  const { data, error } = await db.rpc("record_desk_result", {
    p_request: request,
    p_customer: id,
    p_version: value("version"),
    p_result: input.result,
    p_channel: input.channel,
    p_days: input.days,
    p_note: input.note,
  });
  if (error || !data)
    return {
      error:
        error?.code === "P0002"
          ? "پرونده تغییر کرده است. صفحه را تازه کنید و آخرین نتیجه را ببینید."
          : "ثبت نتیجه تأیید نشد. سابقهٔ پرونده را بررسی کنید.",
    };
  for (const path of [
    "/",
    "/sales",
    "/sales/desk",
    "/sales/intro",
    "/sms/today",
    "/quotes",
    "/customers",
    "/reports",
    "/reports/sales-coverage",
    `/customers/${id}`,
  ])
    revalidatePath(path);
  return { error: null };
}
