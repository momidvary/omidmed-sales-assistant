import { isBlocked, isTextRejection11 } from "@/lib/sms/follow-up";
import { needsFilterReview } from "@/lib/sms/receipt";
import { normalizeIranMobile } from "@/lib/sms/melipayamak";
import { normalizeSearchText } from "@/lib/search/normalize";
import { currentCustomerMatcher, mobilesIn } from "@/lib/prospects/match";
import { readHistory } from "@/lib/supabase/read-history";
import type { createClient } from "@/lib/supabase/server";
import type { DeliveryRow } from "@/lib/sms/follow-up";
import { tehranDateKey } from "@/lib/finance/metrics";

export type Prospect = {
  id: string;
  name: string;
  phone: string | null;
  city: string | null;
  province_resolved: string | null;
  lead_source: string | null;
  lead_stage: string | null;
  customer_code: string | null;
  daily_sms_hidden_through: string | null;
};
export type Introduction = DeliveryRow;

type Lead = Prospect & {
  mobile: string | null;
  intro: Introduction | undefined;
  ready: boolean;
};

// Match the entire pool before pagination, without changing SMS eligibility.
function compact(value: string) {
  return normalizeSearchText(value)
    .replace(/ى/g, "ی")
    .replace(/[أإآ]/g, "ا")
    .replace(/[\s\u200c\u200e\u200f\u064b-\u065fـ().+–-]/g, "");
}

export function searchProspects<T extends Pick<Prospect, "name" | "city" | "province_resolved" | "phone">>(
  leads: T[], query: string,
): T[] {
  if (!query.trim()) return leads;
  const term = compact(query);
  if (!term) return [];
  if (/^\d+$/.test(term)) {
    const mobile = normalizeIranMobile(term);
    const partial = term.replace(/^(?:0098|98)(?=9)/, "0");
    return leads.filter(lead => {
      const phones = mobilesIn(lead.phone);
      if (mobile) return phones.includes(mobile);
      return compact(lead.phone ?? "").includes(term) || phones.some(phone => phone.includes(partial));
    });
  }
  const words = normalizeSearchText(query).split(" ").map(compact).filter(Boolean);
  return leads.filter(lead => {
    const fields = [lead.name, lead.city ?? "", lead.province_resolved ?? ""].map(compact);
    return words.every(word => fields.some(field => field.includes(word)));
  });
}

export async function loadIntroQueue(
  supabase: Awaited<ReturnType<typeof createClient>>,
) {
  const [customers, introductions, buyers] = await Promise.all([
    readHistory<Prospect>((from, to) =>
      supabase
        .from("customers")
        .select(
          "id,name,phone,city,province_resolved,lead_source,lead_stage,customer_code,daily_sms_hidden_through",
        )
        .eq("status", "prospect")
        .is("archived_at", null)
        .order("created_at")
        .order("id")
        .range(from, to),
    ),
    readHistory<Introduction>((from, to) =>
      supabase
        .from("sms_messages")
        .select(
          "id,customer_id,source,recipient,request_success,delivery_status,provider_rec_id,provider_status,mode,retry_of,created_at",
        )
        .order("created_at")
        .order("id")
        .range(from, to),
    ),
    readHistory<{
      name: string | null;
      status: string;
      phone: string | null;
      normalized_phone: string | null;
      province_resolved: string | null;
    }>((from, to) =>
      supabase
        .from("customers")
        .select("name,status,phone,normalized_phone,province_resolved")
        .neq("status", "prospect")
        .order("id")
        .range(from, to),
    ),
  ]);
  const failed = customers.error || introductions.error || buyers.error;
  const buyersByProvince = new Map<string, number>();
  for (const row of buyers.rows) {
    if (row.province_resolved && row.status === "active")
      buyersByProvince.set(
        row.province_resolved,
        (buyersByProvince.get(row.province_resolved) ?? 0) + 1,
      );
  }
  // Match the database guard across screens, also after a phone number changes.
  const byMobile = new Map<string, Introduction>();
  const byCustomer = new Map<string, Introduction>();
  for (const row of introductions.rows) {
    if (
      row.source !== "prospect_intro" &&
      !row.request_success &&
      row.delivery_status !== "unknown" && !needsFilterReview(row) && !isBlocked(row) && !isTextRejection11(row)
    )
      continue;
    const mobile = normalizeIranMobile(row.recipient);
    if (mobile) byMobile.set(mobile, row);
    if (row.customer_id) byCustomer.set(row.customer_id, row);
  }
  const contacted = (lead: Pick<Lead, "intro" | "lead_stage">) =>
    Boolean(lead.intro) ||
    Boolean(lead.lead_stage && lead.lead_stage !== "new");
  // A clinic that is already our customer (same mobile, or same name in the same
  // province) never shows up as a potential customer.
  const isCustomer = currentCustomerMatcher(buyers.rows);
  const today = tehranDateKey(new Date());
  const leads: Lead[] = customers.rows
    .filter(
      (customer) =>
        (!customer.daily_sms_hidden_through ||
          customer.daily_sms_hidden_through < today) &&
        !isCustomer({
          name: customer.name,
          mobiles: mobilesIn(customer.phone),
          province: customer.province_resolved,
        }),
    )
    .map((customer) => {
      const mobile = normalizeIranMobile(customer.phone);
      const intro =
        byCustomer.get(customer.id) ??
        (mobile ? byMobile.get(mobile) : undefined);
      return {
        ...customer,
        mobile,
        intro,
        ready:
          Boolean(mobile) &&
          !contacted({ intro, lead_stage: customer.lead_stage }),
      };
    });
  return { leads, introductions, failed, buyersByProvince, contacted };
}

export function readyLeads(
  { leads, buyersByProvince }: Awaited<ReturnType<typeof loadIntroQueue>>,
  province = "",
) {
  const provinceRank = (name: string) =>
    name === "استان نامشخص" ? -1 : (buyersByProvince.get(name) ?? 0);
  const byHand = (lead: (typeof leads)[number]) =>
    Number(Boolean(lead.customer_code?.startsWith("MANUAL-")));
  const seen = new Set<string>();
  return leads
    .filter(
      (lead) =>
        lead.ready &&
        (!province || (lead.province_resolved ?? "استان نامشخص") === province),
    )
    .toSorted(
      (a, b) =>
        byHand(b) - byHand(a) ||
        provinceRank(b.province_resolved ?? "استان نامشخص") -
          provinceRank(a.province_resolved ?? "استان نامشخص"),
    )
    .filter((lead) => {
      if (!lead.mobile || seen.has(lead.mobile)) return false;
      seen.add(lead.mobile);
      return true;
    });
}
