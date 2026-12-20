"use server";

import { revalidatePath } from "next/cache";
import { notFound, redirect } from "next/navigation";
import { workshopAccess } from "@/lib/workshop/access";
import { latin } from "@/lib/workshop/flow";
import { patternVariables } from "@/lib/workshop/notifications";
import { patternSendingConfigured } from "@/lib/sms/melipayamak";

const path = "/workshop/settings";
function finish(result: string): never {
  revalidatePath("/workshop", "layout");
  redirect(path + "?result=" + result);
}

export async function saveWorkshopSettings(form: FormData) {
  const a = await workshopAccess();
  if (!a || a.role !== "owner") notFound();
  const field = (k: string) => String(form.get(k) ?? "").trim();
  const op = field("op");
  const admin = a.admin;
  const settings = () => admin.from("workshop_settings");
  const save = async (values: Record<string, unknown>) => {
    const { error, data } = await settings()
      .update(values)
      .eq("owner_id", a.owner)
      .select("owner_id")
      .single();
    return !error && !!data;
  };
  if (op === "date") {
    const day = field("day");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) finish("date");
    const { data, error } = await admin.rpc("workshop_set_first_day", {
      p_owner: a.owner,
      p_day: day,
    });
    finish(data === true && !error ? "saved" : "date");
  }
  if (op === "create") {
    const email = field("email").toLowerCase();
    const password = String(form.get("password") ?? "");
    if (
      a.packer ||
      !/^\S+@[^@\s]+\.[^@\s]+$/.test(email) ||
      email.length > 180 ||
      password.length < 10 ||
      Buffer.byteLength(password) > 72
    )
      finish("invalid");
    // Never reassign an existing login or give it access to the owner's CRM.
    const { data, error } = await admin.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
      app_metadata: { workshop_only: true },
    });
    if (error || !data.user) finish("account");
    const uid = data.user.id;
    const { data: bound, error: failed } = await settings()
      .update({ packer_id: uid, packer_active: true })
      .eq("owner_id", a.owner)
      .is("packer_id", null)
      .select("packer_id")
      .maybeSingle();
    if (failed || bound?.packer_id !== uid) {
      // A response may be lost after the binding was committed.
      const check = await settings()
        .select("packer_id")
        .eq("owner_id", a.owner)
        .single();
      if (check.data?.packer_id === uid) finish("created");
      if (!check.error) await admin.auth.admin.deleteUser(uid);
      finish("account");
    }
    finish("created");
  }
  if (op === "pause" || op === "resume") {
    if (!a.packer) finish("account");
    const { data, error } = await settings()
      .update({ packer_active: op === "resume" })
      .eq("owner_id", a.owner)
      .eq("packer_id", a.packer)
      .select("owner_id")
      .single();
    finish(!error && data ? "saved" : "error");
  }
  if (op === "tapin-off" || op === "sms-off") {
    finish(
      (await save(
        op === "tapin-off" ? { tapin_enabled: false } : { sms_enabled: false },
      ))
        ? "saved"
        : "error",
    );
  }
  if (field("confirm") !== "yes") finish("invalid");
  if (op === "tapin") {
    const shop = field("shop"),
      token = field("token");
    const service = field("service"),
      payment = field("payment"),
      insurance = field("insurance");
    const tare = Array.from({ length: 9 }, (_, i) => latin(field("tare" + i)));
    if (
      !shop ||
      shop.length > 120 ||
      (!token && a.options.shop !== shop) ||
      token.length > 4096 ||
      /[\r\n]/.test(token) ||
      !["1", "3", "5"].includes(service) ||
      !["1", "2"].includes(payment) ||
      !["0", "1"].includes(insurance) ||
      tare.some(
        (t) => t !== "" && (!/^[1-9]\d{0,4}$/.test(t) || Number(t) >= 30000),
      )
    )
      finish("invalid");
    const { error } = await admin.rpc("save_workshop_tapin", {
      p_owner: a.owner,
      p_options: { shop, service, payment, insurance, weights: tare.join(",") },
      p_token: token || null,
    });
    finish(error ? "error" : "configured");
  }
  if (op === "sms") {
    const ids = Object.values(patternVariables).map((k) => [
      k,
      latin(field(k)),
    ]);
    if (
      !patternSendingConfigured() ||
      ids.some(([, v]) => !/^[1-9]\d{0,11}$/.test(v)) ||
      new Set(ids.map(([, v]) => v)).size !== ids.length
    )
      finish("patterns");
    finish(
      (await save({ sms_enabled: true, sms_patterns: Object.fromEntries(ids) }))
        ? "saved"
        : "error",
    );
  }
  finish("invalid");
}
