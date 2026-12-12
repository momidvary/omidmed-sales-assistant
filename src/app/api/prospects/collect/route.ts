import crypto from "node:crypto";

import { NextRequest, NextResponse } from "next/server";

import { AiConfigError } from "@/lib/ai/config";
import { allTargets, targetKey } from "@/lib/prospects/collect";
import { collectProspects, SearchProviderLimit } from "@/lib/prospects/run";
import { createAdminClient } from "@/lib/supabase/admin";
import { getTeamContext } from "@/lib/team";

export const runtime = "nodejs";
export const maxDuration = 300;

const BUDGET_MS = 270_000;

function cronAuthorized(request: NextRequest) {
  const expected = process.env.CRON_SECRET?.trim();
  const provided = (request.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "").trim();
  if (!expected || !provided) return false;
  const left = Buffer.from(expected);
  const right = Buffer.from(provided);
  return left.length === right.length && crypto.timingSafeEqual(left, right);
}

async function progress(admin: NonNullable<ReturnType<typeof createAdminClient>>, ownerId: string) {
  const searched = new Set<string>();
  for (let from = 0; ; from += 1000) {
    const { data } = await admin.from("prospect_search_log").select("city,focus")
      .eq("owner_id", ownerId).eq("failed", false).order("id").range(from, from + 999);
    for (const row of data ?? []) searched.add(targetKey(row));
    if ((data ?? []).length < 1000) break;
  }
  const targets = allTargets();
  return { searched: targets.filter(target => searched.has(targetKey(target))).length, total: targets.length };
}

async function run(ownerId: string, searches: number) {
  const admin = createAdminClient();
  if (!admin) return NextResponse.json({ error: "تنظیمات سرور کامل نیست." }, { status: 503 });
  try {
    const results = await collectProspects(admin, ownerId, { searches, budgetMs: BUDGET_MS });
    return NextResponse.json({ results, progress: await progress(admin, ownerId) });
  } catch (error) {
    if (error instanceof SearchProviderLimit) {
      return NextResponse.json({ error: error.message, limit: error.kind }, { status: error.kind === "no_credit" ? 402 : 429 });
    }
    if (error instanceof AiConfigError) return NextResponse.json({ error: error.userMessage }, { status: 503 });
    console.error("Prospect collection failed");
    return NextResponse.json({ error: "جست‌وجو انجام نشد. کمی بعد دوباره تلاش کنید." }, { status: 500 });
  }
}

/** The collection page runs one search per request so progress shows as it goes. */
export async function POST() {
  const team = await getTeamContext();
  if (!team || team.role !== "owner") return NextResponse.json({ error: "فقط مدیر می‌تواند جست‌وجو را اجرا کند." }, { status: 403 });
  return run(team.ownerId, 1);
}

/** Daily refresh from Vercel Cron (08:00 Tehran): revisits the places searched longest ago. */
export async function GET(request: NextRequest) {
  if (!cronAuthorized(request)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const ownerId = process.env.HOLO_SYNC_OWNER_ID?.trim() || process.env.PROSPECT_OWNER_ID?.trim();
  if (ownerId) return run(ownerId, 4);
  const admin = createAdminClient();
  const { data } = admin ? await admin.from("customers").select("owner_id").limit(1).maybeSingle() : { data: null };
  if (!data?.owner_id) return NextResponse.json({ error: "No owner found" }, { status: 503 });
  return run(String(data.owner_id), 4);
}

/** Lets the page show how far the nationwide collection has come. */
export async function PUT() {
  const team = await getTeamContext();
  if (!team) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const admin = createAdminClient();
  if (!admin) return NextResponse.json({ error: "تنظیمات سرور کامل نیست." }, { status: 503 });
  return NextResponse.json({ progress: await progress(admin, team.ownerId) });
}
