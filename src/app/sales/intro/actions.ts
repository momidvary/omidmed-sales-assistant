"use server";

import { revalidatePath } from "next/cache";

import { createClient } from "@/lib/supabase/server";
import { getTeamContext } from "@/lib/team";

import { INTRO_SMS_LIMIT, type TemplateResult } from "./intro-copy";

export async function saveIntroTemplate(_previous: TemplateResult, formData: FormData): Promise<TemplateResult> {
  const rawText = formData.get("message_text");
  const message = typeof rawText === "string" ? rawText.trim() : "";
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
