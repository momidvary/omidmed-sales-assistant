"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";

export default function AutoReceipts() {
  const router = useRouter();
  const [unavailable, setUnavailable] = useState(false);
  useEffect(() => {
    let running = false;
    const controller = new AbortController();
    async function check() {
      if (running || document.visibilityState !== "visible") return;
      running = true;
      try {
        const response = await fetch("/api/sms/refresh-status?recent=1", {
          method: "POST",
          signal: controller.signal,
        });
        if (!response.ok) throw new Error();
        const result = await response.json();
        if (controller.signal.aborted) return;
        setUnavailable(Boolean(result.errors));
        if (result.checked) router.refresh();
      } catch {
        if (!controller.signal.aborted) setUnavailable(true);
      } finally {
        running = false;
      }
    }
    void check();
    const timer = setInterval(check, 300000);
    document.addEventListener("visibilitychange", check);
    return () => {
      controller.abort();
      clearInterval(timer);
      document.removeEventListener("visibilitychange", check);
    };
  }, [router]);
  return unavailable ? (
    <p role="status">
      بررسی خودکار بعضی پیام‌ها کامل نشد. از «استعلام تحویل» کنار هر پیام
      استفاده کنید.
    </p>
  ) : null;
}
