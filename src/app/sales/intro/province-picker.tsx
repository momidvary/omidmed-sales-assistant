"use client";

import styles from "./intro.module.css";

/** Province filter inside the search form; switches as soon as a province is picked. */
export default function ProvincePicker({ value, options }: {
  value: string; options: { name: string; count: number }[];
}) {
  return (
    <div className={styles.provincePicker}>
      <label htmlFor="intro-province">استان</label>
      <select key={value} id="intro-province" name="province" defaultValue={value}
        onChange={event => event.currentTarget.form?.requestSubmit()}>
        <option value="">همهٔ استان‌ها</option>
        {options.map(option => (
          <option key={option.name} value={option.name}>
            {option.name} ({option.count.toLocaleString("fa-IR")})
          </option>
        ))}
      </select>
    </div>
  );
}
