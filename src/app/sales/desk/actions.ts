"use server";

import { inboundTag } from "@/lib/sales/conversion";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { getTeamContext } from "@/lib/team";
import { channels, deskMobile, parseDeskInput } from "@/lib/sales/desk";
import { tehranDateKey } from "@/lib/finance/metrics";

const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

export async function saveDeskResult(form: FormData) {
  const value = (key: string) => String(form.get(key) ?? "").trim();
  const id = value("customer");
  const mobile = deskMobile(value("newMobile"));
  const name = value("name");
  const city = value("city");
  const request = value("request");
  const input = parseDeskInput(
    value("result"),
    value("channel"),
    value("days"),
    value("note"),
  );
  if (
    !input ||
    (form.has("newMobile")
      ? !mobile ||
        !!id ||
        !name ||
        name.length > 180 ||
        city.length > 100 ||
        input.result === "unanswered"
      : !uuid.test(id) || !Number.isFinite(Date.parse(value("version")))) ||
    !uuid.test(request)
  ) {
    return { error: "مشخصات، نتیجه، روش ارتباط و روز پیگیری را بررسی کنید." };
  }
  const team = await getTeamContext();
  if (!team || team.role === "packer") return { error: "دسترسی فروش ندارید." };
  if (value("today") !== tehranDateKey(new Date()))
    return { error: "روز عوض شده است. صفحه را تازه کنید." };
  const db = await createClient();
  const inbound = mobile || value("direction") === "inbound";
  if (inbound && input.result === "unanswered") return { error: "نتیجهٔ پیام ورودی را انتخاب کنید." };
  const args = {
    p_request: request,
    p_result: input.result,
    p_channel: input.channel,
    p_days: input.days,
    p_note: inbound
      ? [input.note.split(" · ").slice(0,2).join(" · "), inboundTag, value("note")].filter(Boolean).join(" · ")
      : input.note,
  };
  const { data, error } = mobile
    ? await db.rpc("record_desk_inbound", {
        ...args,
        p_mobile: mobile,
        p_name: name,
        p_city: city,
        p_via: channels[value("channel") as keyof typeof channels],
      })
    : await db.rpc("record_desk_result", {
        ...args,
        p_customer: id,
        p_version: value("version"),
      });
  if (mobile && error?.code === "23505")
    return {
      error:
        "این شماره قبلاً ثبت شده است. جست‌وجو را تازه کنید یا پرونده‌های بایگانی و ازدست‌رفته را ببینید.",
    };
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
    `/customers/${mobile ? data : id}`,
  ])
    revalidatePath(path);
  return { error: null };
}
