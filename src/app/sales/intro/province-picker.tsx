"use client";

import styles from "./intro.module.css";

/** Province filter for the top bar; switches as soon as a province is picked. */
export default function ProvincePicker({ action, value, options }: {
  action: string; value: string; options: { name: string; count: number }[];
}) {
  return (
    <form className={styles.provincePicker} method="get" action={action}>
      <label htmlFor="intro-province">استان</label>
      <select id="intro-province" name="province" defaultValue={value}
        onChange={event => event.currentTarget.form?.requestSubmit()}>
        <option value="">همهٔ استان‌ها</option>
        {options.map(option => (
          <option key={option.name} value={option.name}>
            {option.name} ({option.count.toLocaleString("fa-IR")})
          </option>
        ))}
      </select>
      <noscript><button type="submit">نمایش</button></noscript>
    </form>
  );
}
