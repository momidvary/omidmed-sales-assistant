import { cache } from "react";
import { getTeamContext } from "@/lib/team";
import { createAdminClient } from "@/lib/supabase/admin";
import { tapinConfig } from "./tapin";
import type { Role } from "./flow";

export type Options = {
  shop?: string;
  service?: string;
  payment?: string;
  insurance?: string;
  weights?: string;
};

// Only the server reads settings. A packer is a standalone auth user, never
// a secretary. Its own CRM tenant remains empty and unrelated to this one.
export const workshopAccess = cache(async () => {
  const who = await getTeamContext();
  if (!who || who.role === "secretary") return null;
  const admin = createAdminClient();
  if (!admin) return null;
  const packing = who.role === "packer";
  const { data: row, error } = await admin
    .from("workshop_settings")
    .select(
      "owner_id,first_day,packer_id,packer_active,tapin_enabled,tapin_options,sms_patterns,sms_enabled",
    )
    .eq(packing ? "packer_id" : "owner_id", who.userId)
    .maybeSingle();
  if (error || !row || !row.first_day) return null;
  if (
    packing
      ? !row.packer_active ||
        row.packer_id !== who.userId ||
        row.owner_id === who.userId
      : row.owner_id !== who.userId
  )
    return null;
  const role: Role = packing ? "work" : "owner";
  return {
    admin,
    role,
    owner: row.owner_id as string,
    from: row.first_day as string,
    packer: row.packer_id as string | null,
    active: row.packer_active === true,
    connected: row.tapin_enabled === true,
    options: row.tapin_options as Options,
    patterns: row.sms_patterns as Record<string, string>,
    sms: row.sms_enabled === true,
  };
});
export type Access = NonNullable<Awaited<ReturnType<typeof workshopAccess>>>;

export async function shippingConfig(a: Access) {
  const opts = a.options;
  if (!a.connected || !opts.shop) return null;
  const { data: token, error } = await a.admin.rpc("read_workshop_tapin", {
    p_owner: a.owner,
    p_shop: opts.shop,
  });
  if (error || typeof token !== "string" || !token) return null;
  return tapinConfig({
    WORKSHOP_TAPIN: "review",
    TAPIN_TOKEN: token,
    TAPIN_SHOP_ID: opts.shop,
    TAPIN_ORDER_TYPE: opts.service,
    TAPIN_PAY_TYPE: opts.payment,
    TAPIN_INSURANCE: opts.insurance,
    TAPIN_TARE_GRAMS: opts.weights,
  });
}
