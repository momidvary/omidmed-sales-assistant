import Link from "next/link";
import { redirect } from "next/navigation";
import AppShell from "@/components/app-shell";
import { getTeamContext } from "@/lib/team";
import { createClient } from "@/lib/supabase/server";
import { readHistory } from "@/lib/supabase/read-history";
import { catalog, type Grant, type Product } from "@/lib/sales/trust";
import Guide from "./guide";

export default async function Trust({
  searchParams,
}: {
  searchParams: Promise<{ customer?: string }>;
}) {
  const team = await getTeamContext();
  if (!team) redirect("/login");
  if (team.role === "packer") redirect("/workshop");
  const id = (await searchParams).customer;
  const owner = team.role === "owner";
  const db = await createClient();
  const [profile, lines, purchases, permissions] = await Promise.all([
    id
      ? db
          .from("customers")
          .select("id,name,city,status,archived_at")
          .eq("owner_id", team.ownerId)
          .eq("id", id)
          .maybeSingle()
      : null,
    readHistory<Product>((from, to) =>
      db
        .from("sales_reference_catalog")
        .select("article_code,product_name")
        .eq("owner_id", team.ownerId)
        .order("article_code")
        .range(from, to),
    ),
    owner && id
      ? readHistory<Product>((from, to) =>
          db
            .from("sales_reference_goods")
            .select("article_code,product_name")
            .eq("owner_id", team.ownerId)
            .eq("customer_id", id)
            .order("article_code")
            .range(from, to),
        )
      : null,
    owner && id
      ? db
          .from("sales_reference_permissions")
          .select(
            "id,article_code,product_name,city,public_label,consent_via,granted_at",
          )
          .eq("owner_id", team.ownerId)
          .eq("customer_id", id)
          .is("revoked_at", null)
          .order("granted_at", { ascending: false })
      : null,
  ]);
  const person = profile?.data ?? null;
  const products = lines.error ? [] : catalog(lines.rows);
  const purchased = new Map(
    purchases && !purchases.error
      ? purchases.rows.map((p) => [p.article_code, p.product_name])
      : [],
  );
  return (
    <AppShell
      active="seller-desk"
      title="راهنمای فروش"
      subtitle="کیفیت کالا، معرفی با اجازه و هزینهٔ حمل"
    >
      <Link href="/sales/desk">بازگشت به میز کار فروشنده</Link>
      {id && !person && <p role="alert">پرونده پیدا نشد یا در دسترس نیست.</p>}
      {lines.error && (
        <p role="alert">فهرست خریدها کامل خوانده نشد. معرفی غیرفعال است.</p>
      )}
      {purchases?.error && (
        <p role="alert">
          خریدهای این پرونده کامل خوانده نشد. ثبت اجازه غیرفعال است.
        </p>
      )}
      {permissions?.error && (
        <p role="alert">
          اجازه‌ها خوانده نشدند. قبل از معرفی صفحه را تازه کنید.
        </p>
      )}
      <Guide
        key={person?.id ?? "general"}
        person={person}
        products={products}
        purchased={products.filter(
          (p) => purchased.get(p.article_code) === p.product_name,
        )}
        owner={owner && !permissions?.error}
        grants={(permissions?.data ?? []) as Grant[]}
      />
    </AppShell>
  );
}
