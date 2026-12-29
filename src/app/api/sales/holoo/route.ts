import { createClient } from "@/lib/supabase/server";
import { getTeamContext } from "@/lib/team";
import { tehranDateKey } from "@/lib/finance/metrics";
import { lookupMobile, recentPurchases } from "@/lib/sales/holoo";

function reply(body: object, status = 200) {
  return Response.json(body, {
    status,
    headers: {
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

// Authenticated, exact-match lookup only. No Holoo credentials in the browser.
export async function POST(request: Request) {
  const team = await getTeamContext();
  if (!team || !["owner", "secretary"].includes(team.role))
    return reply({ error: "forbidden" }, 403);
  if (
    request.headers.get("content-type")?.split(";")[0] !== "application/json" ||
    Number(request.headers.get("content-length")) > 256
  )
    return reply({ error: "invalid" }, 400);
  const input = await request.json().catch(() => null);
  const phone = lookupMobile(input?.mobile);
  if (!phone) return reply({ error: "invalid" }, 400);
  const db = await createClient();
  const failed = () => reply({ error: "unavailable" }, 503);
  const people = await db
    .from("customers")
    .select("id,name,city,phone,holo_last_synced_at")
    .eq("owner_id", team.ownerId)
    .not("holo_last_synced_at", "is", null)
    .is("archived_at", null)
    .eq("normalized_phone", phone)
    .limit(2);
  if (people.error) return failed();
  if (!people.data.length) return reply({ error: "missing" }, 404);
  const p = people.data[0];
  if (people.data.length !== 1 || (p.phone && lookupMobile(p.phone) !== phone))
    return reply({ error: "ambiguous" }, 409);
  const { data: sales, error } = await db
    .from("invoices")
    .select("id,invoice_date,holo_creation_at")
    .eq("owner_id", team.ownerId)
    .eq("customer_id", p.id)
    .eq("source", "holo_agent")
    .or("holo_is_deleted.is.null,holo_is_deleted.eq.false")
    .gt("total_amount", 0)
    .lte("invoice_date", tehranDateKey(new Date()))
    .order("invoice_date", { ascending: false })
    .order("holo_creation_at", { ascending: false, nullsFirst: false })
    .order("id")
    .limit(3);
  if (error) return failed();
  const lines = sales.length
    ? await db
        .from("invoice_items")
        .select("invoice_id,product_name,quantity,line_total")
        .eq("owner_id", team.ownerId)
        .in(
          "invoice_id",
          sales.map((s) => s.id),
        )
        .gt("quantity", 0)
        .gt("line_total", 0)
        .order("id")
    : { data: [], error: null };
  if (lines.error || !lines.data) return failed();
  return reply({
    customerId: p.id,
    name: p.name,
    city: p.city,
    profileSyncedAt: p.holo_last_synced_at,
    purchases: recentPurchases(sales, lines.data).map((purchase, i) => ({
      ...purchase,
      createdAt: sales[i].holo_creation_at ?? null,
    })),
  });
}
