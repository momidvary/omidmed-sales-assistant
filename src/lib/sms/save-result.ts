import type { SupabaseClient } from "@supabase/supabase-js";
import { isFilterCode, filterNotice, validReceipt } from "./receipt";

// Retry only the database write. If the first write committed but its
// response was lost, never overwrite a later delivery report or send again.
export async function saveSmsResult(
  db: SupabaseClient, owner: string, id: string,
  result: { success: boolean; recId: string | null; status: string },
) {
  if (result.success ? !validReceipt(result.recId) : result.recId !== null) return false;
  const review = !result.success && isFilterCode(result.status);
  const patch = {
    provider_rec_id: result.recId,
    request_success: result.success,
    provider_status: review ? `${filterNotice} (کد 7)` : result.status || null,
    delivery_status: review ? "unknown" : result.success ? "accepted" : "rejected",
    ...(review ? { provider_result_unknown_at: new Date().toISOString() } : {}),
    error_message: review ? filterNotice : result.success ? null : result.status,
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
        const { data } = await row().select("provider_rec_id,request_success,delivery_status,provider_status")
          .eq("owner_id", owner).eq("id", id).maybeSingle();
        if (data?.request_success === result.success && data.provider_rec_id === result.recId &&
            (result.success || (review ? data.delivery_status === "unknown" && data.provider_status === patch.provider_status : data.delivery_status === "rejected"))) return true;
      }
    } catch { /* Treat transport loss as uncertain until the second attempt. */ }
  }
  return false;
}
