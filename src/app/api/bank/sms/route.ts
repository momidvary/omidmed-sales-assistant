import crypto from "node:crypto";

import { NextResponse } from "next/server";

import { readForwarderPayload } from "@/lib/bank/sms";
import { ingestBankSms } from "@/lib/bank/sms-ingest";
import { createAdminClient } from "@/lib/supabase/admin";

// Receives bank SMS from the SMS forwarder app on the owner's phone.
// The phone has no login: the request carries BANK_SMS_SECRET, either as
// "Authorization: Bearer <secret>" or as "key" in the JSON body (the
// forwarder's JSON template can hold it when headers are not available).
export const runtime = "nodejs";
export const maxDuration = 30;

const MAX_BODY_BYTES = 16_000;

function secureEqual(left: string, right: string) {
  const a = crypto.createHash("sha256").update(left).digest();
  const b = crypto.createHash("sha256").update(right).digest();
  return crypto.timingSafeEqual(a, b);
}

function text(value: unknown) {
  return typeof value === "string" ? value : typeof value === "number" ? String(value) : "";
}

function receivedAt(value: unknown) {
  const number = Number(value);
  if (!Number.isFinite(number) || number <= 0) return null;
  // Seconds or milliseconds since 1970.
  const date = new Date(number < 1e12 ? number * 1000 : number);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

export async function POST(request: Request) {
  const secret = process.env.BANK_SMS_SECRET?.trim();
  if (!secret || secret.length < 16) {
    return NextResponse.json({ ok: false, error: "BANK_SMS_SECRET is not set on the server." }, { status: 503 });
  }

  const raw = await request.text();
  if (raw.length > MAX_BODY_BYTES) {
    return NextResponse.json({ ok: false, error: "Too large" }, { status: 413 });
  }
  const payload = readForwarderPayload(raw);
  const bearer = /^Bearer\s+(.+)$/i.exec(request.headers.get("authorization") ?? "")?.[1]?.trim() ?? "";
  const provided = bearer || text(payload?.key).trim();
  if (!provided || !secureEqual(provided, secret)) {
    return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
  }
  if (!payload) {
    return NextResponse.json({ ok: false, error: "Body must be JSON" }, { status: 400 });
  }

  const body = text(payload.text ?? payload.message ?? payload.body);
  const sender = text(payload.from ?? payload.sender);
  if (!body.trim()) {
    return NextResponse.json({ ok: false, error: "No SMS text" }, { status: 400 });
  }

  const admin = createAdminClient();
  const ownerId = (process.env.BANK_SMS_OWNER_ID ?? process.env.HOLO_SYNC_OWNER_ID)?.trim();
  if (!admin || !ownerId) {
    return NextResponse.json(
      { ok: false, error: "SUPABASE_SERVICE_ROLE_KEY and HOLO_SYNC_OWNER_ID (or BANK_SMS_OWNER_ID) are required." },
      { status: 503 },
    );
  }

  try {
    const result = await ingestBankSms(admin, ownerId, {
      sender,
      body,
      receivedAt: receivedAt(payload.receivedStamp ?? payload.sentStamp ?? payload.timestamp),
    });
    return NextResponse.json({ ok: true, ...result });
  } catch (error) {
    // 500 makes the forwarder retry later.
    return NextResponse.json(
      { ok: false, error: error instanceof Error ? error.message : "Save failed" },
      { status: 500 },
    );
  }
}
