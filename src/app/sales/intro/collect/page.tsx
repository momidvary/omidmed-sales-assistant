import Link from "next/link";
import { redirect } from "next/navigation";

import AppShell from "@/components/app-shell";
import { isOwner } from "@/lib/team";

import styles from "../intro.module.css";
import Collector from "./collector";

export default async function CollectProspects() {
  if (!(await isOwner())) redirect("/sales/intro");
  return (
    <AppShell active="sales" title="جمع‌آوری فیزیوتراپیست‌های کل کشور"
      subtitle="جست‌وجوی خودکار در سایت‌ها و فهرست‌های پزشکی، شهر به شهر و به ترتیب استان‌های پرمشتری">
      <section className={styles.panel}>
        <header className={styles.panelHeader}>
          <h2>پیشرفت جمع‌آوری</h2>
          <Link href="/sales/intro">بازگشت به مشتریان بالقوه</Link>
        </header>
        <Collector />
      </section>
    </AppShell>
  );
}
