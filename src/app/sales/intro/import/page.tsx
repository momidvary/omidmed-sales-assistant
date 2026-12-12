import Link from "next/link";

import AppShell from "@/components/app-shell";

import styles from "../intro.module.css";
import ImportForm from "./import-form";

export default function ImportProspects() {
  return (
    <AppShell active="sales" title="افزودن یکجای مشتری بالقوه" subtitle="فیزیوتراپیست‌ها و کلینیک‌هایی که از سایت‌ها، اینستاگرام یا نظام پزشکی پیدا کرده‌اید">
      <section className={styles.panel}>
        <header className={styles.panelHeader}>
          <h2>فهرست تازه</h2>
          <Link href="/sales/intro">بازگشت به پیشنهادهای امروز</Link>
        </header>
        <ImportForm />
      </section>
    </AppShell>
  );
}
