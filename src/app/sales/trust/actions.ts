"use server";

import { revalidatePath } from "next/cache";
import { getTeamContext } from "@/lib/team";
import { createClient } from "@/lib/supabase/server";
import {
  methods,
  knownCity,
  safeName,
  eligibleProduct,
  introduction,
  type Product,
} from "@/lib/sales/trust";

const denied = "دسترسی یا اطلاعات معتبر نیست. صفحه را تازه کنید.";
const path = "/sales/trust";
type Selection = { customer: string; city: string; product: Product };
function valid(s: Selection) {
  return (
    typeof s?.customer === "string" &&
    typeof s.city === "string" &&
    !!knownCity(s.city) &&
    typeof s.product?.article_code === "string" &&
    typeof s.product.product_name === "string" &&
    eligibleProduct(s.product)
  );
}

export async function grant(
  s: Selection,
  label: string,
  via: string,
  confirmed: boolean,
) {
  const team = await getTeamContext();
  if (
    team?.role !== "owner" ||
    !valid(s) ||
    typeof label !== "string" ||
    !safeName(label.trim()) ||
    !Object.hasOwn(methods, via) ||
    confirmed !== true
  )
    return denied;
  const db = await createClient();
  // RLS validates the exact current customer, city and Holoo purchase atomically.
  const { error } = await db.from("sales_reference_permissions").insert({
    customer_id: s.customer,
    article_code: s.product.article_code,
    product_name: s.product.product_name,
    city: s.city,
    public_label: label.trim(),
    consent_via: via,
  });
  if (error)
    return error.code === "23505"
      ? "برای این کالا اجازهٔ فعال ثبت شده است."
      : "ثبت نشد. شهر، وضعیت پرونده و خرید این مدل را دوباره بررسی کنید.";
  revalidatePath(path);
  return "";
}

export async function revoke(id: string) {
  const team = await getTeamContext();
  if (team?.role !== "owner") return denied;
  const db = await createClient();
  const { error, data } = await db
    .from("sales_reference_permissions")
    .update({ revoked_at: new Date().toISOString() })
    .eq("owner_id", team.ownerId)
    .eq("id", id)
    .is("revoked_at", null)
    .select("id")
    .single();
  if (error || !data) return "لغو تأیید نشد. صفحه را تازه و دوباره بررسی کنید.";
  revalidatePath(path);
  return "";
}

export async function resolveReference(s: Selection) {
  const team = await getTeamContext();
  if (!team || team.role === "packer" || !valid(s))
    return { message: denied, reply: "" };
  const db = await createClient();
  const { data: recipient, error: readError } = await db
    .from("customers")
    .select("city")
    .eq("id", s.customer)
    .eq("owner_id", team.ownerId)
    .is("archived_at", null)
    .single();
  if (readError || recipient?.city !== s.city)
    return { message: denied, reply: "" };
  const { data, error } = await db.rpc("sales_reference_for", {
    p_recipient: s.customer,
    p_article: s.product.article_code,
    p_product: s.product.product_name,
    p_city: s.city,
  });
  const reply =
    !error && typeof data === "string"
      ? introduction(data, s.city, s.product)
      : "";
  return {
    reply,
    message: error
      ? "استعلام انجام نشد. نامی معرفی نکنید."
      : reply
        ? ""
        : "برای این شهر و مدل، معرفی مجاز پیدا نشد. از پاسخ بدون نام استفاده کنید.",
  };
}
