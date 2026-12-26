import type { TargetKind } from "@/lib/sales/sms-targets";

/** Snapshot of what the ranking described at display time. Names and phones are unnecessary. */
export type ListViewTarget = {
  customerId: string;
  kind: TargetKind;
  score: number;
  product: { key: string; label: string } | null;
};

/** Use the server's signed list for identity/score and the mounted list for membership. */
export function displayedList(serverList: ListViewTarget[], visibleIds: string[]) {
  if (!Array.isArray(visibleIds) || visibleIds.length > serverList.length) return null;
  const visible = new Set(visibleIds);
  const items = serverList.filter(item => visible.has(item.customerId));
  if (items.length !== visibleIds.length) return null;
  return items.map((item, index) => ({ ...item, position: index + 1 }));
}

// A generic panel refusal can affect the whole line. Stop this confirmation
// here so continuing with the remaining recipients needs a fresh decision.
export async function sendDailyQueue<T>(
  queue: T[],
  send: (target: T) => Promise<boolean | "refused">,
) {
  let refresh = false;
  for (const [index, target] of queue.entries()) {
    const result = await send(target);
    if (result === "refused") return { refresh: true, remaining: queue.length - index - 1 };
    if (result) refresh = true;
  }
  return { refresh, remaining: 0 };
}
