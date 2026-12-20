"use server";

import { createHash, randomUUID } from "node:crypto";
import { processDispatch, suggestions } from "@/lib/workshop/tapin";
import { queueDispatch, phase } from "@/lib/workshop/dispatch";
import { after } from "next/server";
import {
  workshopAccess as access,
  shippingConfig,
  type Access,
} from "@/lib/workshop/access";

import { isServiceLine } from "@/lib/products/service-lines";
import {
  normalizeIranMobile,
  patternSendingConfigured,
  sendPatternSms,
} from "@/lib/sms/melipayamak";
import {
  advance,
  freshTask,
  message,
  type Task,
  type Item,
  type Order,
  type Command,
  type Notice,
  type Role,
} from "@/lib/workshop/flow";
import {
  priorStartStatus,
  startStatus,
  configuredBody,
  failureStatus,
} from "@/lib/workshop/notifications";

type RecordRow = {
  id: string;
  invoice_number: string;
  invoice_date: string;
  total_amount: number;
  discount_amount: number;
  customer_id: string;
  updated_at: string;
  order_sms_status: string | null;
  order_sms_at: string | null;
  customer: {
    name: string;
    phone: string | null;
    address: string | null;
    city: string | null;
  };
  details: {
    row_number: number;
    product_name: string;
    quantity: number;
    unit_price: number;
    line_total: number;
    holo_article_code: string | null;
  }[];
  book: { signature: string; task: Task; revision: number } | null;
};
function invoices(a: Access) {
  return a.admin
    .from("invoices")
    .select(
      "id,invoice_number,invoice_date,total_amount,discount_amount,customer_id,updated_at,order_sms_status,order_sms_at,customer:customers!invoices_customer_owner_fk(name,phone,address,city),details:invoice_items(row_number,product_name,quantity,unit_price,line_total,holo_article_code),book:workshop_book(signature,revision,task)",
    )
    .eq("owner_id", a.owner)
    .eq("source", "holo_agent")
    .eq("holo_fac_type", "F")
    .gte("invoice_date", a.from)
    .or("holo_is_deleted.is.null,holo_is_deleted.eq.false")
    .order("invoice_date", { ascending: false })
    .order("id");
}
function read(row: RecordRow): Order {
  // Holoo deletes and reinserts detail rows on a full sync. Never key a tick
  // by invoice_items.id, or let a changed item inherit somebody else's tick.
  const items: Item[] = [...row.details]
    .sort(
      (a, b) =>
        a.row_number - b.row_number ||
        (a.holo_article_code || "").localeCompare(b.holo_article_code || "") ||
        a.product_name.localeCompare(b.product_name) ||
        a.quantity - b.quantity ||
        a.unit_price - b.unit_price,
    )
    .map((l) => ({
      name: l.product_name,
      sku: l.holo_article_code ?? "",
      qty: Number(l.quantity),
      price: Number(l.unit_price),
      lineTotal: Number(l.line_total),
      unit:
        /^01\d{5}$/.test(l.holo_article_code ?? "") &&
        l.product_name.includes("پد")
          ? "جفت"
          : /^0[23]\d{5}$/.test(l.holo_article_code ?? "")
            ? "عدد"
            : "",
    }));
  const lines = items.filter((i) => i.qty > 0 && !isServiceLine(i.name));
  const signature = createHash("sha256")
    .update(
      JSON.stringify([
        row.customer_id,
        row.invoice_number,
        row.invoice_date,
        lines,
      ]),
    )
    .digest("hex");
  const book = Array.isArray(row.book) ? row.book[0] : row.book;
  const changed = !!book && book.signature !== signature;
  return {
    id: row.id,
    no: String(row.invoice_number ?? ""),
    date: row.invoice_date,
    customer: row.customer?.name?.trim() || "نام مشتری ثبت نشده",
    address: row.customer?.address?.trim() || "",
    city: row.customer?.city?.trim() || "",
    previousDefect: changed && !!book?.task.issues.length,
    signature,
    lines,
    charges: items.filter((i) => !lines.includes(i)),
    total: Number(row.total_amount),
    discount: Number(row.discount_amount),
    revision: book?.revision ?? 0,
    registered: row.order_sms_status,
    changed,
    task: changed ? freshTask() : (book?.task ?? freshTask()),
  };
}
function visible(o: Order, role: Role) {
  const operation = o.task.pending?.tapin;
  if (
    operation?.startedAt &&
    Date.now() - Date.parse(operation.startedAt) > 90000
  ) {
    delete operation.startedAt;
    operation.attempted = true;
    for (const p of operation.parcels)
      if (p.stage === "queue") {
        p.stage = "unknown";
        p.reason = "پاسخ قطعی نرسیده است. ابتدا پنل تاپین را بررسی کنید.";
      }
  }
  if (role === "owner") return o;
  const task = structuredClone(o.task);
  task.notices = [];
  for (const batch of [...task.sent, ...(task.pending ? [task.pending] : [])]) {
    if (batch.tapin)
      batch.tapin = {
        key: "",
        attempted: batch.tapin.attempted,
        parcels: batch.tapin.parcels.map((p) => ({
          stage: p.stage,
          id: role === "send" && p.id ? "registered" : undefined,
        })),
      };
  }
  return { ...o, registered: null, task };
}
export async function fetchBook() {
  const a = await access();
  if (!a) return null;
  const orders: Order[] = [];
  for (let page = 0; ; page++) {
    const { data, error } = await invoices(a).range(page * 80, page * 80 + 79);
    if (error || !data) throw new Error("خواندن دفتر ممکن نشد.");
    for (const row of data as unknown as RecordRow[]) {
      const o = read(row);
      if (o.lines.length || o.changed) orders.push(visible(o, a.role));
    }
    if (data.length < 80) break;
  }
  // Only the owner sees operational notification errors. An absent provider
  // response is not a reason to run the send again.
  const notices = orders.flatMap((o) =>
    o.task.notices.filter((n) => n.status === "pending"),
  );
  for (let i = 0; i < notices.length; i += 75) {
    const list = notices.slice(i, i + 75);
    const { data } = await a.admin
      .from("sms_messages")
      .select(
        "client_request_id,request_success,delivery_status,provider_status",
      )
      .eq("owner_id", a.owner)
      .in(
        "client_request_id",
        list.map((n) => n.id),
      );
    for (const n of list) {
      const log = data?.find((r) => r.client_request_id === n.id);
      if (
        log?.delivery_status === "undelivered" ||
        log?.delivery_status === "failed" ||
        log?.delivery_status === "rejected"
      )
        n.status = failureStatus(log.provider_status ?? "");
      else if (log?.request_success) n.status = "accepted";
      else if (Date.now() - Date.parse(n.at) > 90000) n.status = "unknown";
    }
  }
  return { orders, role: a.role, connected: a.connected, smsActive: a.sms };
}

async function startHistory(a: Access, row: RecordRow) {
  const status = startStatus(row.order_sms_status);
  if (status) return status;
  if (row.order_sms_at && !row.order_sms_status) return "unknown";
  // Includes start patterns sent from the customer page outside the sync.
  const { data, error } = await a.admin
    .from("sms_messages")
    .select("message_text,request_success,delivery_status")
    .eq("owner_id", a.owner)
    .eq("customer_id", row.customer_id)
    .eq("mode", "pattern")
    .eq("source", "customer")
    .gte("created_at", row.invoice_date + "T00:00:00+03:30")
    .order("created_at", { ascending: false })
    .limit(150);
  if (error || !data) return "unknown";
  // An incomplete history cannot rule out an earlier accepted start.
  return (
    priorStartStatus(row.invoice_number, data) ??
    (data.length === 150 ? "unknown" : null)
  );
}
async function transmit(
  a: Access,
  row: RecordRow,
  n: Notice,
  bodyId: number,
  to: string,
) {
  const outgoing = message(n, row.invoice_number);
  const { data, error } = await a.admin
    .from("sms_messages")
    .insert({
      owner_id: a.owner,
      client_request_id: n.id,
      customer_id: row.customer_id,
      source: "customer",
      mode: "pattern",
      sender: "service-line",
      recipient: to,
      message_text: outgoing.text,
      request_success: false,
      delivery_status: "unknown",
    })
    .select("id")
    .single();
  if (error || !data) return;
  const log = a.admin.from("sms_messages");
  try {
    const result = await sendPatternSms({ bodyId, to, args: outgoing.args });
    await log
      .update({
        request_success: result.success,
        provider_status: result.status || null,
        provider_rec_id: result.recId,
        error_message: result.success ? null : result.status,
        delivery_status: result.success ? "accepted" : "rejected",
        sent_at: new Date().toISOString(),
      })
      .eq("owner_id", a.owner)
      .eq("id", data.id);
  } catch {
    await log
      .update({
        provider_status: "provider_result_unknown",
        provider_result_unknown_at: new Date().toISOString(),
        delivery_status: "unknown",
      })
      .eq("owner_id", a.owner)
      .eq("id", data.id);
  }
}

export async function getDraft(id: string, revision: number) {
  const a = await access();
  if (!a || a.role !== "owner") return null;
  const cfg = await shippingConfig(a);
  if (!cfg) return null;
  const { data, error } = await invoices(a).eq("id", id).maybeSingle();
  if (error || !data) return null;
  const row = data as unknown as RecordRow;
  const o = read(row);
  if (!o.task.pending || o.changed || o.revision !== revision) return null;
  try {
    return await suggestions(o, cfg, normalizeIranMobile(row.customer?.phone));
  } catch {
    return null;
  }
}

export async function updateBook(
  id: string,
  revision: number,
  signature: string,
  cmd: Command,
) {
  const refresh = "فاکتور تغییر کرده است. فهرست را تازه کنید.";
  const a = await access();
  if (!a) return { error: "دسترسی به دفتر ندارید." };
  const { data, error } = await invoices(a).eq("id", id).maybeSingle();
  if (error || !data) return { error: refresh };
  const row = data as unknown as RecordRow;
  const current = read(row);
  if (
    current.signature !== signature ||
    current.changed ||
    revision !== current.revision
  )
    return { error: refresh };
  if (
    cmd.type === "handover" &&
    cmd.manual &&
    a.connected &&
    !current.task.pending?.boxes.some((b) => b.handedAt)
  )
    return { error: refresh };
  let order: Order;
  try {
    order = advance(
      current,
      cmd,
      a.role,
      new Date().toISOString(),
      randomUUID(),
    );
  } catch {
    return { error: "این تغییر مجاز نیست. تعداد و وضعیت را بررسی کنید." };
  }
  const tapin = cmd.type === "pack" || cmd.type === "tapin";
  const cfg = tapin ? await shippingConfig(a) : null;
  if (tapin && order.task.pending) {
    const batch = order.task.pending;
    if (cmd.type === "pack") {
      batch.tapin = queueDispatch(
        batch,
        randomUUID(),
        new Date().toISOString(),
      );
      if (!cfg)
        batch.tapin = {
          key: batch.tapin.key,
          parcels: batch.boxes.map(() => ({ stage: "setup" })),
        };
    } else if (!cfg) return { error: "اتصال تاپین فعال نیست." };
  }
  const n = order.task.notices[current.task.notices.length];
  const mobile = normalizeIranMobile(row.customer?.phone);
  const bodyId = n && configuredBody(n.kind, a.patterns);
  if (n) {
    const suppression =
      n.kind === "preparing" ? await startHistory(a, row) : null;
    n.status =
      suppression ??
      (!a.sms
        ? "preview"
        : !mobile
          ? "noMobile"
          : !bodyId ||
              !patternSendingConfigured() ||
              !/^[0-9۰-۹a-zA-Z/-]{1,20}$/.test(row.invoice_number)
            ? "setup"
            : "pending");
  }
  const { data: won, error: writeError } = await a.admin.rpc(
    "commit_workshop",
    {
      p_owner: a.owner,
      p_invoice: row.id,
      p_updated: row.updated_at,
      p_revision: revision,
      p_signature: signature,
      p_task: order.task,
      p_claim_start:
        n?.kind === "preparing" &&
        a.sms &&
        (n.status === "pending" || n.status === "covered") &&
        row.order_sms_status === null,
    },
  );
  if (writeError || won !== true) return { error: refresh };
  if (tapin && cfg && order.task.pending) {
    // Commit a durable reservation and unique manual id BEFORE any remote
    // request. Only the winner of the revision check can contact Tapin.
    const manual = cmd.type === "tapin" ? cmd.draft : undefined;
    const sync = cmd.type === "tapin" && cmd.sync === true;
    after(async () => {
      const batch = order.task.pending!;
      batch.tapin = await processDispatch(order, cfg, mobile, manual, sync);
      order.task.log.unshift({
        at: new Date().toISOString(),
        role: a.role,
        text: "تاپین • " + phase(batch),
      });
      // Re-read in case Holoo refreshed updated_at. Never overwrite another
      // phone's edit or bind a receipt to a different packing batch.
      const currentRow = await invoices(a).eq("id", row.id).maybeSingle();
      if (!currentRow.data || currentRow.error) return;
      const latest = currentRow.data as unknown as RecordRow;
      const fresh = read(latest);
      if (
        fresh.changed ||
        fresh.revision !== order.revision ||
        fresh.task.pending?.tapin?.key !== batch.tapin.key
      )
        return;
      await a.admin.rpc("commit_workshop", {
        p_owner: a.owner,
        p_invoice: row.id,
        p_updated: latest.updated_at,
        p_revision: order.revision,
        p_signature: signature,
        p_task: order.task,
        p_claim_start: false,
      });
    });
  }
  if (n?.status === "pending" && bodyId && mobile) {
    // The committed transition is the only sender. A timeout is surfaced to
    // management rather than repeated by opening the page or ticking again.
    after(async () => {
      await transmit(a, row, n, bodyId, mobile);
    });
  }
  return { order: visible(order, a.role) };
}
