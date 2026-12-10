"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";

export default function RefreshQueue() {
  const router = useRouter();

  useEffect(() => {
    function refreshVisibleQueue() {
      if (document.visibilityState === "visible") router.refresh();
    }

    const timer = window.setInterval(refreshVisibleQueue, 5 * 60_000);
    document.addEventListener("visibilitychange", refreshVisibleQueue);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", refreshVisibleQueue);
    };
  }, [router]);

  return null;
}
