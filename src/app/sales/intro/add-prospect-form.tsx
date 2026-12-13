"use client";

import Link from "next/link";
import { useActionState } from "react";

import { addProspect, type AddProspectResult } from "./actions";
import styles from "./intro.module.css";

const initialState: AddProspectResult = { status: "idle", text: "" };

export default function AddProspectForm() {
  // Keep what was typed when the entry is refused, so one wrong digit does not clear the form.
  const [{ result, typed, turn }, action, pending] = useActionState(
    async (previous: { result: AddProspectResult; typed: Record<string, string>; turn: number }, formData: FormData) => {
      const next = await addProspect(previous.result, formData);
      const kept = next.status === "error"
        ? Object.fromEntries([...formData].filter((entry): entry is [string, string] => typeof entry[1] === "string"))
        : {};
      return { result: next, typed: kept, turn: previous.turn + 1 };
    },
    { result: initialState, typed: {}, turn: 0 },
  );

  return (
    <section className={`${styles.panel} ${styles.addPanel}`} aria-labelledby="add-prospect-heading">
      <h2 id="add-prospect-heading">افزودن دستی مشتری بالقوه</h2>
      <form key={turn} action={action} className={styles.addForm}>
        <label>نام کلینیک یا فیزیوتراپیست
          <input name="name" required maxLength={180} defaultValue={typed.name} autoComplete="off" />
        </label>
        <label>موبایل
          <input name="mobile" required maxLength={40} inputMode="tel" dir="ltr" placeholder="09171234567"
            defaultValue={typed.mobile} autoComplete="off" />
        </label>
        <label>شهر یا استان
          <input name="city" maxLength={100} defaultValue={typed.city} autoComplete="off" />
        </label>
        <label>از کجا پیدا شد؟ (اختیاری)
          <input name="source" maxLength={180} placeholder="اینستاگرام، معرفی، نمایشگاه" defaultValue={typed.source} autoComplete="off" />
        </label>
        <button type="submit" disabled={pending}>{pending ? "در حال افزودن…" : "افزودن"}</button>
      </form>
      {result.status !== "idle" && (
        <p role={result.status === "error" ? "alert" : "status"} className={styles.templateNotice}>
          {result.text}{result.link && <> <Link href={result.link.href}>{result.link.label}</Link></>}
        </p>
      )}
    </section>
  );
}
