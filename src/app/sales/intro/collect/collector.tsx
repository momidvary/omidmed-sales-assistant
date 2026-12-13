"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import styles from "../intro.module.css";

type Result = { target: { province: string; city: string }; found: number; verified: number; added: number; error?: string };
type Progress = { searched: number; total: number };

const fa = (value: number) => value.toLocaleString("fa-IR");
const PARALLEL = 3;
const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

export default function Collector() {
  const [progress, setProgress] = useState<Progress | null>(null);
  const [running, setRunning] = useState(false);
  const [log, setLog] = useState<Result[]>([]);
  const [notice, setNotice] = useState("");
  const stop = useRef(false);

  useEffect(() => {
    fetch("/api/prospects/collect", { method: "PUT" }).then(response => response.json())
      .then(data => data.progress && setProgress(data.progress)).catch(() => undefined);
  }, []);

  const worker = useCallback(async () => {
    let failures = 0;
    while (!stop.current && failures < 3) {
      const response = await fetch("/api/prospects/collect", { method: "POST" }).catch(() => null);
      const data = response ? await response.json().catch(() => ({})) : {};
      if (response?.status === 429) {
        // OpenAI is busy: wait a minute, then carry on.
        setNotice(data.error ?? "سرویس شلوغ است؛ یک دقیقه بعد ادامه می‌دهد.");
        await wait(60_000);
        continue;
      }
      if (!response?.ok) {
        failures += 1;
        setNotice(data.error ?? "ارتباط قطع شد؛ دوباره تلاش می‌شود.");
        if (response && response.status < 500) { stop.current = true; break; }
        await wait(15_000 * failures);
        continue;
      }
      const results: Result[] = data.results ?? [];
      if (results.length && results.every(row => row.error)) {
        failures += 1;
        setNotice(results[0].error ?? "جست‌وجو انجام نشد.");
        await wait(15_000 * failures);
      } else {
        failures = 0;
        setNotice("");
      }
      setLog(current => [...(data.results ?? []), ...current].slice(0, 200));
      if (data.progress) {
        setProgress(data.progress);
        if (data.progress.searched >= data.progress.total) stop.current = true;
      }
      if (!data.results?.length) stop.current = true;
    }
  }, []);

  async function start() {
    stop.current = false;
    setNotice("");
    setRunning(true);
    // Staggered so each worker sees the place the previous one reserved.
    await Promise.all(Array.from({ length: PARALLEL }, (_, index) =>
      new Promise(resolve => setTimeout(resolve, index * 3_000)).then(worker)));
    setRunning(false);
  }

  const added = log.reduce((sum, row) => sum + row.added, 0);
  const done = progress ? progress.searched >= progress.total : false;

  return (
    <div className={styles.templateForm}>
      {progress && (
        <p>
          {fa(progress.searched)} جست‌وجو از {fa(progress.total)} جست‌وجوی کل کشور انجام شده است
          {done ? "؛ جمع‌آوری کامل است و از این به بعد هر روز صبح خودکار به‌روز می‌شود." : "."}
        </p>
      )}
      {progress && <progress max={progress.total} value={progress.searched} style={{ width: "100%" }} />}
      <small>
        هر جست‌وجو یک شهر را می‌گردد و حدود یک دقیقه طول می‌کشد. فقط شماره‌هایی ثبت می‌شوند که برنامه آن‌ها را روی صفحهٔ منبع دیده باشد.
        تا وقتی این صفحه باز است کار ادامه دارد؛ اگر بستید، دفعهٔ بعد از همان‌جا ادامه می‌دهد.
      </small>
      <div className={styles.templateActions}>
        {running ? (
          <button type="button" onClick={() => { stop.current = true; }}>توقف بعد از جست‌وجوهای در حال اجرا</button>
        ) : (
          <button type="button" onClick={start} disabled={done}>{progress?.searched ? "ادامهٔ جمع‌آوری" : "شروع جمع‌آوری"}</button>
        )}
      </div>
      {notice && <p role="alert" className={styles.templateNotice}>{notice}</p>}
      {log.length > 0 && (
        <>
          <p>در این نوبت {fa(added)} مشتری بالقوهٔ تازه اضافه شد.</p>
          <ul className={styles.historyList}>
            {log.map((row, index) => (
              <li key={index}>
                <div className={styles.historyMeta}>
                  <strong>{row.target.city} · {row.target.province}</strong>
                  <span>{row.error ?? `${fa(row.found)} پیدا شد، ${fa(row.verified)} تأیید شد، ${fa(row.added)} اضافه شد`}</span>
                </div>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}
