"use server";

import { hasLink, introLinkWarning } from "@/lib/sms/follow-up";
import { revalidatePath } from "next/cache";

import { currentCustomerMatcher, mobilesIn } from "@/lib/prospects/match";
import { normalizeIranMobile } from "@/lib/sms/melipayamak";
import { readHistory } from "@/lib/supabase/read-history";
import { createClient } from "@/lib/supabase/server";
import { getTeamContext } from "@/lib/team";

import { INTRO_SMS_LIMIT, type TemplateResult } from "./intro-copy";

export async function saveIntroTemplate(_previous: TemplateResult, formData: FormData): Promise<TemplateResult> {
  const rawText = formData.get("message_text");
  const message = typeof rawText === "string" ? rawText.trim() : "";
  if (hasLink(message)) return { status: "error", text: introLinkWarning };
  if (!message || message.length > INTRO_SMS_LIMIT) {
    return { status: "error", text: "متن پیامک باید بین ۱ تا ۱۵۰۰ نویسه باشد." };
  }
  const team = await getTeamContext();
  if (!team) return { status: "error", text: "برای ذخیرهٔ متن دوباره وارد برنامه شوید." };

  const supabase = await createClient();
  const { error } = await supabase.from("prospect_intro_templates").upsert({
    owner_id: team.ownerId,
    message_text: message,
  });
  if (error) return { status: "error", text: "متن ذخیره نشد. دوباره تلاش کنید." };

  revalidatePath("/sales/intro");
  return { status: "saved", text: "متن پیش‌فرض پیامک معرفی ذخیره شد." };
}

export type AddProspectResult = {
  status: "idle" | "added" | "error";
  text: string;
  link?: { href: string; label: string };
};

type KnownCustomer = {
  id: string; name: string; status: string; phone: string | null; normalized_phone: string | null;
  province_resolved: string | null;
};

export async function addProspect(_previous: AddProspectResult, formData: FormData): Promise<AddProspectResult> {
  const field = (name: string, max: number) => {
    const value = formData.get(name);
    return typeof value === "string" ? value.trim().slice(0, max) : "";
  };
  const name = field("name", 180);
  const mobile = normalizeIranMobile(field("mobile", 40));
  if (!name) return { status: "error", text: "نام کلینیک یا فیزیوتراپیست را بنویسید." };
  if (!mobile) return { status: "error", text: "شمارهٔ موبایل درست نیست. نمونهٔ درست: ۰۹۱۷۱۲۳۴۵۶۷" };
  const team = await getTeamContext();
  if (!team) return { status: "error", text: "برای افزودن مشتری دوباره وارد برنامه شوید." };

  const supabase = await createClient();
  const known = await readHistory<KnownCustomer>((from, to) => supabase.from("customers")
    .select("id,name,status,phone,normalized_phone,province_resolved").order("id").range(from, to));
  if (known.error) return { status: "error", text: "فهرست مشتریان فعلی خوانده نشد. دوباره تلاش کنید." };
  const existing = known.rows.find(row =>
    [...mobilesIn(row.phone), ...mobilesIn(row.normalized_phone)].includes(mobile));
  if (existing) {
    const list = existing.status === "prospect" ? "مشتریان بالقوه" : "مشتریان";
    return {
      status: "error",
      text: `این شماره از قبل با نام «${existing.name}» در ${list} هست و دوباره اضافه نشد.`,
      link: { href: `/customers/${existing.id}`, label: "دیدن پرونده" },
    };
  }

  const { data, error } = await supabase.from("customers").insert({
    name,
    phone: mobile,
    normalized_phone: mobile,
    city: field("city", 100) || null,
    lead_source: field("source", 180) || null,
    status: "prospect",
    lead_stage: "new",
    priority: "normal",
    customer_code: `MANUAL-${Date.now()}`,
  }).select("id,province_resolved").single();
  if (error || !data) return { status: "error", text: "ذخیره انجام نشد. دوباره تلاش کنید." };

  revalidatePath("/sales/intro");
  // The list hides clinics that look like a current customer; say so instead of letting the new row vanish.
  const isCustomer = currentCustomerMatcher(known.rows.filter(row => row.status !== "prospect"));
  if (isCustomer({ name, mobiles: [mobile], province: data.province_resolved })) {
    return {
      status: "added",
      text: `«${name}» ثبت شد، ولی چون هم‌نام یکی از مشتریان فعلی همان استان است در این فهرست نشان داده نمی‌شود.`,
      link: { href: `/customers/${data.id}`, label: "دیدن پرونده" },
    };
  }
  return {
    status: "added",
    text: `«${name}» به مشتریان بالقوه اضافه شد.`,
    link: { href: `/sales/intro?clinic=${data.id}#intro-messages`, label: "آماده‌کردن پیامک معرفی" },
  };
}
