"use server";

import { getTeamContext } from "@/lib/team";
import { createClient } from "@/lib/supabase/server";
import { readHistory } from "@/lib/supabase/read-history";
import { tehranDateKey } from "@/lib/finance/metrics";
import { inspectPanel, type PanelRequest } from "@/lib/sms/panel-report";
import { normalizeSender } from "@/lib/sms/melipayamak";
import { workshopAccess } from "@/lib/workshop/access";

export async function inspectToday() {
  const team = await getTeamContext();
  if (team?.role !== "owner")
    return { error: "فقط مدیر می‌تواند گزارش پنل را بررسی کند." };
  const linkedOwner =
    process.env.HOLO_SYNC_OWNER_ID?.trim() ||
    process.env.PROSPECT_OWNER_ID?.trim() ||
    (await workshopAccess())?.owner;
  if (!linkedOwner || linkedOwner !== team.ownerId)
    return { error: "اتصال پنل این تیم روی سرور تأیید نشده است." };
  const db = await createClient();
  const since = tehranDateKey(new Date()) + "T00:00:00+03:30";
  const history = await readHistory<PanelRequest>((from, to) =>
    db
      .from("sms_messages")
      .select("source,recipient,created_at,message_text,provider_status,provider_rec_id,mode,request_success,delivery_status")
      .eq("owner_id", team.ownerId)
      .gte("created_at", since)
      .eq("sender", normalizeSender(process.env.MELIPAYAMAK_SENDER))
      .neq("mode", "pattern")
      .order("id")
      .range(from, to),
  );
  if (history.error) return { error: "سوابق پیامک برنامه خوانده نشد." };
  return inspectPanel(history.rows);
}
