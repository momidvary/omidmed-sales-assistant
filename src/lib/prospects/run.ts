import type { SupabaseClient } from "@supabase/supabase-js";

import { providerErrorMessage, redactForLog, resolveAiConfig } from "@/lib/ai/config";

import {
  pageShowsMobile, parseFound, pickTargets, resultSchema, searchInput, searchInstructions, targetKey,
  isSafeSourceUrl, type FoundProspect, type SearchTarget,
} from "./collect";
import { currentCustomerMatcher, mobilesIn } from "./match";

/** OpenAI refused for money or speed: stop the whole run instead of failing every city. */
export class SearchProviderLimit extends Error {
  constructor(readonly kind: "no_credit" | "rate_limit") {
    super(kind === "no_credit"
      ? "اعتبار حساب OpenAI تمام شده است. بعد از شارژ حساب، جمع‌آوری را ادامه دهید."
      : "OpenAI موقتاً درخواست زیادی گرفته است. یک دقیقه بعد ادامه می‌دهد.");
  }
}

export type SearchSummary = { target: SearchTarget; found: number; verified: number; added: number; error?: string };

type OpenAiResponse = {
  output_text?: string;
  output?: { type?: string; content?: { type?: string; text?: string }[] }[];
};

async function readAll<T>(load: (from: number, to: number) => PromiseLike<{ data: unknown[] | null; error: unknown }>) {
  const rows: T[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await load(from, from + 999);
    if (error) throw new Error("read failed");
    rows.push(...((data ?? []) as T[]));
    if ((data ?? []).length < 1000) return rows;
  }
}

function outputText(data: OpenAiResponse) {
  if (data.output_text?.trim()) return data.output_text;
  return (data.output ?? []).filter(item => item.type === "message")
    .flatMap(item => item.content ?? []).filter(part => part.type === "output_text")
    .map(part => part.text ?? "").join("\n");
}

async function searchWeb(target: SearchTarget, signal: AbortSignal) {
  const { apiKey, model } = resolveAiConfig("prospect_search");
  const response = await fetch("https://api.openai.com/v1/responses", {
    method: "POST",
    headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      model,
      instructions: searchInstructions(),
      input: searchInput(target),
      tools: [{
        type: "web_search",
        search_context_size: "high",
        user_location: { type: "approximate", country: "IR", city: target.city, timezone: "Asia/Tehran" },
        filters: { blocked_domains: ["instagram.com", "facebook.com"] },
      }],
      text: { format: { type: "json_schema", name: "physio_prospects", strict: true, schema: resultSchema } },
      max_output_tokens: 6000,
      store: false,
    }),
    signal,
    cache: "no-store",
  });
  const data = (await response.json().catch(() => ({}))) as OpenAiResponse;
  if (response.status === 429) {
    const code = JSON.stringify(data);
    throw new SearchProviderLimit(/insufficient_quota|credit_balance|billing/.test(code) ? "no_credit" : "rate_limit");
  }
  if (!response.ok) {
    console.error("Prospect search failed", { status: response.status, body: redactForLog(JSON.stringify(data)) });
    throw new Error(providerErrorMessage(response.status));
  }
  return parseFound(outputText(data), target.city);
}

/** Opens the source page (https only, small, quick) and checks the mobile is printed there. */
async function verify(prospect: FoundProspect) {
  try {
    let url = prospect.sourceUrl;
    for (let hop = 0; hop < 3; hop += 1) {
      if (!isSafeSourceUrl(url)) return false;
      const response = await fetch(url, {
        redirect: "manual",
        signal: AbortSignal.timeout(8_000),
        headers: { "User-Agent": "Mozilla/5.0 (compatible; prospect-check)", Accept: "text/html,*/*" },
        cache: "no-store",
      });
      const next = response.headers.get("location");
      if (response.status >= 300 && response.status < 400 && next) { url = new URL(next, url).toString(); continue; }
      if (!response.ok) return false;
      const text = (await response.text()).slice(0, 2_000_000);
      return pageShowsMobile(text, prospect.mobile);
    }
    return false;
  } catch {
    return false;
  }
}

async function mapLimit<T, R>(items: T[], limit: number, work: (item: T) => Promise<R>) {
  const results: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) { const index = next++; results[index] = await work(items[index]); }
  }));
  return results;
}

/**
 * Runs the next web searches for this team, adds every new clinic whose mobile
 * is confirmed on its source page as a potential customer, and logs each search.
 * Stops starting new searches once the time budget is used.
 */
export async function collectProspects(admin: SupabaseClient, ownerId: string, options: { searches: number; budgetMs: number }) {
  const started = Date.now();
  const [log, buyers, known] = await Promise.all([
    readAll<{ city: string; focus: string; searched_at: string }>((from, to) => admin.from("prospect_search_log")
      .select("city,focus,searched_at").eq("owner_id", ownerId)
      .order("searched_at", { ascending: false }).range(from, to)),
    readAll<{ province_resolved: string | null }>((from, to) => admin.from("customers")
      .select("province_resolved").eq("owner_id", ownerId).eq("status", "active").is("archived_at", null)
      .order("id").range(from, to)),
    readAll<{ name: string | null; status: string; phone: string | null; normalized_phone: string | null; province_resolved: string | null }>(
      (from, to) => admin.from("customers").select("name,status,phone,normalized_phone,province_resolved")
        .eq("owner_id", ownerId).order("id").range(from, to)),
  ]);
  const lastSearched = new Map<string, string>();
  for (const row of log) if (!lastSearched.has(targetKey(row))) lastSearched.set(targetKey(row), row.searched_at);
  const customersByProvince = new Map<string, number>();
  for (const row of buyers) {
    if (row.province_resolved) customersByProvince.set(row.province_resolved, (customersByProvince.get(row.province_resolved) ?? 0) + 1);
  }
  // Any number already on file (customer or prospect) is skipped, and so is a
  // clinic whose name matches a current customer in the same province.
  const knownMobiles = new Set(known.flatMap(row => [...mobilesIn(row.phone), ...mobilesIn(row.normalized_phone)]));
  const isCustomer = currentCustomerMatcher(known.filter(row => row.status !== "prospect"));

  const summaries: SearchSummary[] = [];
  for (const target of pickTargets(lastSearched, customersByProvince, options.searches)) {
    const remaining = options.budgetMs - (Date.now() - started);
    if (remaining < 45_000) break;
    const summary: SearchSummary = { target, found: 0, verified: 0, added: 0 };
    // Reserve the place first so searches running side by side pick different cities.
    const { data: reserved } = await admin.from("prospect_search_log").insert({
      owner_id: ownerId, province: target.province, city: target.city, focus: target.focus, failed: true,
    }).select("id").single();
    try {
      const found = (await searchWeb(target, AbortSignal.timeout(Math.min(remaining - 20_000, 150_000))))
        .filter(prospect => !knownMobiles.has(prospect.mobile) &&
          !isCustomer({ name: prospect.name, mobiles: [prospect.mobile], province: target.province }));
      summary.found = found.length;
      const checks = await mapLimit(found, 8, verify);
      const verified = found.filter((_, index) => checks[index]);
      summary.verified = verified.length;
      // Another search running in parallel may have just added the same clinic.
      const { data: taken } = verified.length
        ? await admin.from("customers").select("normalized_phone").eq("owner_id", ownerId)
          .in("normalized_phone", verified.map(prospect => prospect.mobile))
        : { data: [] };
      const takenMobiles = new Set((taken ?? []).map(row => row.normalized_phone));
      const confirmed = verified.filter(prospect => !takenMobiles.has(prospect.mobile));
      if (confirmed.length) {
        const stamp = Date.now();
        const { error } = await admin.from("customers").insert(confirmed.map((prospect, index) => ({
          owner_id: ownerId,
          name: prospect.name,
          phone: prospect.mobile,
          normalized_phone: prospect.mobile,
          city: prospect.city,
          province: target.province,
          lead_source: prospect.sourceUrl,
          status: "prospect",
          lead_stage: "new",
          priority: "normal",
          customer_code: `WEB-${stamp}-${index + 1}`,
        })));
        if (error) throw new Error("ذخیرهٔ کلینیک‌های پیدا‌شده انجام نشد.");
        summary.added = confirmed.length;
        for (const prospect of confirmed) knownMobiles.add(prospect.mobile);
      }
    } catch (error) {
      if (error instanceof SearchProviderLimit) {
        // Not a real search: free the place so it is retried first next time.
        if (reserved) await admin.from("prospect_search_log").delete().eq("id", reserved.id);
        throw error;
      }
      summary.error = error instanceof Error && /[؀-ۿ]/.test(error.message) ? error.message : "جست‌وجو انجام نشد.";
    }
    if (reserved) {
      await admin.from("prospect_search_log").update({
        found: summary.found, verified: summary.verified, added: summary.added, failed: Boolean(summary.error),
      }).eq("id", reserved.id);
    }
    summaries.push(summary);
  }
  return summaries;
}
