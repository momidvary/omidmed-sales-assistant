importScripts("core.js", "advisor.js");
chrome.storage.local.setAccessLevel({ accessLevel: "TRUSTED_CONTEXTS" });
function prune(rows) {
  return rows.filter((x) => x.at > Date.now() - 90 * 86400000).slice(0, 500);
}
let queue = Promise.resolve();
function change(fn) {
  const task = queue.then(async () => {
    const { rows = [] } = await chrome.storage.local.get("rows");
    const updated = prune(await fn(prune(rows)));
    await chrome.storage.local.set({ rows: updated });
    return updated;
  });
  queue = task.catch(() => {});
  return task;
}
const sessionKey = (id) => "chat:" + id;
async function context(id) {
  const key = sessionKey(id);
  const object = (await chrome.storage.session.get(key))[key];
  if (object?.expires > Date.now()) return object;
  if (object) await chrome.storage.session.remove(key);
  return null;
}
async function pseudonym(id) {
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw Error();
  let { salt } = await chrome.storage.local.get("salt");
  if (!salt) {
    salt = crypto.randomUUID();
    await chrome.storage.local.set({ salt });
  }
  const bytes = new TextEncoder().encode(salt + id);
  return Array.from(
    new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)),
  ).join("-");
}
const validId = (id) => typeof id === "string" && /^[0-9a-f-]{36}$/.test(id);
async function update(rows, msg, panel, via) {
  if (msg.type === "remove") return rows.filter((x) => x.id !== msg.id);
  if (msg.type === "clear") {
    await chrome.storage.session.clear();
    await chrome.storage.local.remove("salt");
    return [];
  }
  if (msg.type === "save") {
    const question = redact(msg.question ?? ""),
      reply = redact(msg.reply ?? "");
    if (!question || !reply) throw Error();
    const old = rows.find((x) => x.id === msg.id);
    const channel = old?.channel || msg.channel;
    if (!panel || !Object.values(services).includes(channel)) throw Error();
    const item = {
      ...old,
      id: old?.id || crypto.randomUUID(),
      channel,
      question,
      reply,
      at: old?.at || Date.now(),
      private: false,
      approved: true,
      result: msg.result,
    };
    if (old && (question !== old.question || reply !== old.reply))
      delete item.evidence;
    return [item, ...rows.filter((x) => x.id !== item.id)];
  }
  if (!validId(msg.session)) return rows;
  const name = sessionKey(msg.session);
  if (msg.type === "end" || msg.type === "unlink") {
    await chrome.storage.session.remove(name);
    if (msg.type === "unlink")
      for (const row of rows.filter((x) => x.session === msg.session)) {
        delete row.key;
        delete row.evidence;
      }
    return rows;
  }
  if (msg.type === "link") {
    const key = await pseudonym(msg.customerId);
    if (rows.some((x) => x.session === msg.session && x.key && x.key !== key))
      throw Error();
    const sales = salesAdvisor.summary(msg.purchases);
    await chrome.storage.session.set({
      [name]: { key, sales, expires: Date.now() + 8 * 3600000 },
    });
    for (const row of rows) if (row.session === msg.session) row.key = key;
    return salesAdvisor.reconcile(rows, key, sales);
  }
  if (msg.type !== "turn" || !validId(msg.turn) || !via) return rows;
  const old = rows.find((x) => x.id === msg.turn && x.session === msg.session);
  if (old?.approved || (!old && msg.out)) return rows;
  const row = old || {
    id: msg.turn,
    session: msg.session,
    channel: via,
    at: Date.now(),
    question: "",
    reply: "",
    approved: false,
    result: "open",
  };
  const part = msg.out ? "reply" : "question";
  if (salesAdvisor.sensitive(msg.txt)) row.private = true;
  const text = row.private ? "[خصوصی]" : redact(msg.txt);
  row[part] = (row[part] + "\n" + text).trim().slice(-800);
  if (msg.out) row.answered = Date.now();
  const link = await context(msg.session);
  if (link) row.key = link.key;
  return [row, ...rows.filter((x) => x.id !== row.id)];
}
chrome.runtime.onInstalled.addListener(() =>
  chrome.alarms.create("prune", { periodInMinutes: 60 }),
);
chrome.alarms.onAlarm.addListener(async () => {
  await change((rows) => rows);
  const state = await chrome.storage.session.get(null);
  await chrome.storage.session.remove(
    Object.keys(state).filter(
      (k) => k.startsWith("chat:") && state[k].expires <= Date.now(),
    ),
  );
});
chrome.runtime.onMessage.addListener((msg, sender, respond) => {
  const panel = sender.url === chrome.runtime.getURL("index.html");
  if (panel && msg.type === "openHoloo") {
    openHoloo(msg.mobile)
      .then((ok) => respond({ ok }))
      .catch(() => respond({ ok: false }));
    return true;
  }
  const via = service(sender.url);
  if (
    !panel &&
    !(via && ["turn", "end"].includes(msg.type) && sender.frameId === 0)
  )
    return false;
  change((rows) => update(rows, msg, panel, via))
    .then(async (rows) => {
      if (!panel) {
        const saved =
          msg.type === "turn" &&
          rows.some(
            (row) =>
              row.id === msg.turn &&
              row.session === msg.session &&
              !row.approved &&
              !row.private &&
              (msg.out ? !!row.reply : !!row.question),
          );
        return respond({ ok: true, saved });
      }
      const link = msg.session ? await context(msg.session) : null;
      respond({ ok: true, rows, sales: link?.sales });
    })
    .catch(() => respond({ ok: false }));
  return true;
});
// The popup can disappear as soon as the tab opens. Hold only the requested
// mobile in worker memory for one hand-off to that specific top-level tab.
const lookupUrl = "https://omidmed-sales-assistant.vercel.app/sales/holoo";
const requests = new Map();
async function openHoloo(mobile) {
  if (typeof mobile !== "string" || !/^09[0-9]{9}$/.test(mobile)) return false;
  const ticket = crypto.randomUUID();
  const url = lookupUrl + "#lookup=" + chrome.runtime.id + "." + ticket;
  const tab = await chrome.tabs.create({ url, active: true });
  if (!Number.isInteger(tab.id)) return false;
  requests.set(ticket, { tab: tab.id, expires: Date.now() + 30000, mobile });
  setTimeout(() => requests.delete(ticket), 30000);
  return true;
}
chrome.runtime.onMessageExternal.addListener((msg, sender, reply) => {
  if (
    msg?.type !== "consumeHoloo" ||
    sender.frameId !== 0 ||
    sender.url?.split("#")[0] !== lookupUrl
  )
    return false;
  const pending = requests.get(msg.ticket);
  if (
    !pending ||
    pending.tab !== sender.tab?.id ||
    pending.expires <= Date.now()
  )
    return false;
  requests.delete(msg.ticket);
  reply({ mobile: pending.mobile });
  return false;
});
