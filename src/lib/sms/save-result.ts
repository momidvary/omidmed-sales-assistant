import type { SupabaseClient } from "@supabase/supabase-js";
import { validReceipt } from "./receipt";

// Retry only the database write. If the first write committed but its
// response was lost, never overwrite a later delivery report or send again.
export async function saveSmsResult(
  db: SupabaseClient, owner: string, id: string,
  result: { success: boolean; recId: string | null; status: string },
) {
  if (result.success ? !validReceipt(result.recId) : result.recId !== null) return false;
  const patch = {
    provider_rec_id: result.recId,
    request_success: result.success,
    provider_status: result.status || null,
    delivery_status: result.success ? "accepted" : "rejected",
    error_message: result.success ? null : result.status,
    sent_at: new Date().toISOString(),
  };
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const row = () => db.from("sms_messages");
      const write = await row().update(patch).eq("owner_id", owner).eq("id", id)
        .eq("delivery_status", "unknown").is("provider_rec_id", null)
        .eq("request_success", false).select("id").maybeSingle();
      if (!write.error && write.data) return true;
      if (!write.error) {
        const { data } = await row().select("provider_rec_id,request_success,delivery_status")
          .eq("owner_id", owner).eq("id", id).maybeSingle();
        if (data?.request_success === result.success && data.provider_rec_id === result.recId &&
            (result.success || data.delivery_status === "rejected")) return true;
      }
    } catch { /* Treat transport loss as uncertain until the second attempt. */ }
  }
  return false;
}
