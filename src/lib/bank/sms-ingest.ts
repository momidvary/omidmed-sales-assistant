import crypto from "node:crypto";

import type { SupabaseClient } from "@supabase/supabase-js";

import { autoCategory, autoConfirmChoice, suggestDepositMatches, type CounterpartyRule, type OpenInvoice } from "./matching";
import { isSecretCode, looksLikeBankSms, parseBankSms, smsDescription, smsFingerprint, type ParsedBankSms } from "./sms";

// Stores one forwarded SMS and turns it into a bank transaction. Runs with
// the service role (the phone has no login), so every query names the owner
// explicitly instead of relying on row level security.

export type IngestResult =
  | { status: "ignored"; reason: string }
  | { status: "duplicate" }
  | { status: "unread"; reason: string }
  | { status: "parsed"; transactionId: string; kind: "deposit" | "withdrawal"; autoConfirmed: boolean };

const DAY_MS = 86_400_000;

function hashOf(sender: string, body: string) {
  return crypto.createHash("sha256").update(`${sender}\n${body}`).digest("hex");
}

async function ensureAccount(admin: SupabaseClient, ownerId: string, sms: ParsedBankSms) {
  if (!sms.accountNo) return null;
  await admin
    .from("bank_accounts")
    .upsert(
      { owner_id: ownerId, bank: sms.bank, account_no: sms.accountNo },
      { onConflict: "owner_id,bank,account_no", ignoreDuplicates: true },
    );
  const { data } = await admin
    .from("bank_accounts")
    .select("label")
    .eq("owner_id", ownerId)
    .eq("bank", sms.bank)
    .eq("account_no", sms.accountNo)
    .maybeSingle();
  return (data?.label as string | null) ?? null;
}

/** A statement row for the same money already imported before the SMS arrived. */
async function statementTwin(admin: SupabaseClient, ownerId: string, sms: ParsedBankSms) {
  if (sms.balanceRial === null) return null;
  const { data } = await admin
    .from("bank_transactions")
    .select("id")
    .eq("owner_id", ownerId)
    .eq("source", "statement")
    .eq("kind", sms.kind)
    .eq("amount_rial", sms.amountRial)
    .eq("balance_rial", sms.balanceRial)
    .eq("tx_date", sms.gregorianDate)
    .limit(1)
    .maybeSingle();
  return (data?.id as string | undefined) ?? null;
}

async function loadRules(admin: SupabaseClient, ownerId: string, kind: "deposit" | "withdrawal") {
  const { data } = await admin
    .from("bank_counterparty_rules")
    .select("kind,match_type,match_value,category,customer_id")
    .eq("owner_id", ownerId)
    .eq("kind", kind)
    .limit(5000);
  return (data ?? []) as CounterpartyRule[];
}

/** Unsettled invoices from two weeks before to a week after the deposit. */
async function recentOpenInvoices(admin: SupabaseClient, ownerId: string, txDate: string): Promise<OpenInvoice[]> {
  const day = Date.parse(txDate);
  const since = new Date(day - 14 * DAY_MS).toISOString().slice(0, 10);
  const until = new Date(day + 7 * DAY_MS).toISOString().slice(0, 10);
  const { data } = await admin
    .from("invoices")
    .select("id,customer_id,invoice_number,invoice_date,total_amount")
    .eq("owner_id", ownerId)
    .is("settled_at", null)
    .or("holo_is_deleted.is.null,holo_is_deleted.eq.false")
    .gt("total_amount", 0)
    .gte("invoice_date", since)
    .lte("invoice_date", until)
    .limit(2000);
  const rows = (data ?? []) as Array<{
    id: string;
    customer_id: string;
    invoice_number: string;
    invoice_date: string;
    total_amount: number | string;
  }>;
  const paid = new Map<string, number>();
  for (let index = 0; index < rows.length; index += 200) {
    const { data: allocations } = await admin
      .from("bank_payment_allocations")
      .select("invoice_id,amount_toman")
      .eq("owner_id", ownerId)
      .in("invoice_id", rows.slice(index, index + 200).map((row) => row.id));
    for (const row of allocations ?? []) {
      const id = row.invoice_id as string;
      paid.set(id, (paid.get(id) ?? 0) + Number(row.amount_toman));
    }
  }
  return rows
    .filter((row) => row.customer_id)
    .map((row) => ({
      id: row.id,
      customer_id: row.customer_id,
      invoice_number: row.invoice_number,
      invoice_date: String(row.invoice_date).slice(0, 10),
      total_amount: Number(row.total_amount),
      paid_amount: paid.get(row.id) ?? 0,
    }));
}

async function tryAutoConfirm(admin: SupabaseClient, ownerId: string, transactionId: string, sms: ParsedBankSms) {
  const [openInvoices, rules] = await Promise.all([
    recentOpenInvoices(admin, ownerId, sms.gregorianDate),
    loadRules(admin, ownerId, "deposit"),
  ]);
  const suggestions = suggestDepositMatches({
    deposit: { amount_rial: sms.amountRial, tx_date: sms.gregorianDate, counterparty_card: null, counterparty_name: null },
    customers: [],
    rules,
    openInvoices,
  });
  const choice = autoConfirmChoice(suggestions, openInvoices, sms.gregorianDate);
  if (!choice) return false;

  const { error } = await admin.rpc("confirm_bank_deposit", {
    p_transaction_id: transactionId,
    p_customer_id: choice.customerId,
    p_invoice_ids: choice.invoiceIds,
  });
  if (error) return false;
  await admin.from("bank_transactions").update({ category_source: "auto" }).eq("id", transactionId).eq("owner_id", ownerId);
  return true;
}

export async function ingestBankSms(
  admin: SupabaseClient,
  ownerId: string,
  input: { sender: string; body: string; receivedAt: string | null },
): Promise<IngestResult> {
  const body = input.body.trim().slice(0, 2000);
  const sender = input.sender.trim().slice(0, 60);
  if (!body) return { status: "ignored", reason: "empty" };

  if (isSecretCode(body)) return { status: "ignored", reason: "code" };
  const parsed = parseBankSms(body, sender);
  // Personal messages are never stored.
  if (!parsed.ok && !looksLikeBankSms(body, sender)) return { status: "ignored", reason: "not_bank" };

  const { data: message, error: messageError } = await admin
    .from("bank_sms_messages")
    .upsert(
      {
        owner_id: ownerId,
        sender: sender || null,
        body,
        body_hash: hashOf(sender, body),
        received_at: input.receivedAt,
        status: parsed.ok ? "parsed" : "unread",
        reason: parsed.ok ? null : parsed.reason,
      },
      { onConflict: "owner_id,body_hash", ignoreDuplicates: true },
    )
    .select("id")
    .maybeSingle();
  if (messageError) throw new Error(`SMS was not saved: ${messageError.message}`);
  if (!message) return { status: "duplicate" };
  if (!parsed.ok) return { status: "unread", reason: parsed.reason };

  const sms = parsed.sms;
  const twin = await statementTwin(admin, ownerId, sms);
  if (twin) {
    await admin.from("bank_sms_messages").update({ status: "duplicate", transaction_id: twin }).eq("id", message.id);
    return { status: "duplicate" };
  }

  const label = await ensureAccount(admin, ownerId, sms);
  const category =
    sms.kind === "withdrawal"
      ? autoCategory(await loadRules(admin, ownerId, "withdrawal"), {
          kind: sms.kind,
          is_fee: sms.isFee,
          counterparty_card: null,
          counterparty_name: null,
        })
      : null;

  const { data: inserted, error: insertError } = await admin
    .from("bank_transactions")
    .upsert(
      {
        owner_id: ownerId,
        source: "sms",
        sms_message_id: message.id,
        bank: sms.bank,
        account_no: sms.accountNo ?? "-",
        fingerprint: smsFingerprint(sms),
        jalali_date: sms.jalaliDate,
        tx_date: sms.gregorianDate,
        tx_time: sms.time,
        description: smsDescription(sms, label),
        kind: sms.kind,
        amount_rial: sms.amountRial,
        balance_rial: sms.balanceRial,
        is_fee: sms.isFee,
        category: category?.category ?? null,
        category_source: category?.source ?? null,
        review_status: category ? "confirmed" : "pending",
        reviewed_at: category ? new Date().toISOString() : null,
      },
      { onConflict: "owner_id,fingerprint", ignoreDuplicates: true },
    )
    .select("id")
    .maybeSingle();
  if (insertError) throw new Error(`Transaction was not saved: ${insertError.message}`);
  if (!inserted) {
    await admin.from("bank_sms_messages").update({ status: "duplicate" }).eq("id", message.id);
    return { status: "duplicate" };
  }
  await admin.from("bank_sms_messages").update({ transaction_id: inserted.id }).eq("id", message.id);

  const autoConfirmed = sms.kind === "deposit" ? await tryAutoConfirm(admin, ownerId, inserted.id, sms) : false;
  return { status: "parsed", transactionId: inserted.id, kind: sms.kind, autoConfirmed };
}
