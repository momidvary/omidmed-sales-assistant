import Link from "next/link";
import { notFound } from "next/navigation";
import { getTeamContext } from "@/lib/team";

import { fetchBook, updateBook, getDraft } from "./actions";
import Workshop from "./workshop";

export const maxDuration = 60;
export default async function WorkshopPage() {
  const board = await fetchBook();
  if (!board && (await getTeamContext())?.role === "packer") {
    return (
      <main className="wk" dir="rtl">
        <div className="wk-shell">
          <section className="wk-card">
            <h2>دسترسی به دفتر فعال نیست</h2>
            <p>برای بررسی دسترسی با مدیر کارگاه صحبت کنید.</p>
            <form method="post" action="/auth/signout">
              <button className="wk-outline">خروج از حساب</button>
            </form>
          </section>
        </div>
      </main>
    );
  }
  if (!board) notFound();
  return (
    <Workshop
      home={
        board.role === "owner" && (
          <>
            <Link href="/">خانه</Link>
            <Link href="/workshop/settings">تنظیمات دفتر</Link>
          </>
        )
      }
      initial={board.orders}
      smsActive={board.smsActive}
      role={board.role}
      reload={fetchBook}
      record={updateBook}
      connected={board.connected}
      loadDraft={board.role === "owner" ? getDraft : undefined}
    />
  );
}
