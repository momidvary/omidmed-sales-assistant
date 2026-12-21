import { normalizeSearchText } from "../search/normalize";
import { tehranDateKey } from "../finance/metrics";
import { receiptState, type SmsReceipt } from "../sms/receipt";

export const results = {
  price: { label: "قیمت خواست", days: 1 },
  promise: { label: "قول خرید داد", days: 3 },
  later: { label: "بعداً پیگیری شود", days: 7 },
  stock: { label: "هنوز موجودی دارد", days: 30 },
  unanswered: { label: "پاسخ نداد", days: 1 },
  bought: { label: "خرید کرد", days: 0 },
  decline: { label: "تمایلی ندارد", days: 0 },
} as const;
export type DeskResult = keyof typeof results;
export const channels = {
  whatsapp: "واتس‌اپ",
  phone: "تلفن",
  sms: "پیامک",
  bale: "بله",
  instagram: "اینستاگرام",
  rubika: "روبیکا",
  website: "سایت",
  in_person: "حضوری",
  other: "سایر",
};
export function parseDeskInput(
  key: string,
  via: string,
  interval: string,
  raw: string,
) {
  if (
    !Object.hasOwn(results, key) ||
    !Object.hasOwn(channels, via) ||
    raw.length > 500
  )
    return null;
  const result = key as DeskResult;
  const channel = ["whatsapp", "sms", "phone", "in_person"].includes(via)
    ? via
    : "other";
  const days = results[result].days === 0 ? null : Number(interval);
  if (days !== null && (!Number.isInteger(days) || days < 1 || days > 365))
    return null;
  const note = [
    results[result].label,
    channels[via as keyof typeof channels],
    raw.trim(),
  ]
    .filter(Boolean)
    .join(" · ");
  return { result, channel, days, note };
}

export type Person = {
  id: string;
  name: string;
  phone: string | null;
  city: string | null;
  status: string;
  next_followup_at: string | null;
  updated_at: string;
  daily_sms_hidden_through: string | null;
};
export type Last = {
  customer_id: string;
  followup_at: string;
  notes: string | null;
  channel: string;
  outcome: string;
  desk_result: DeskResult | null;
};
export type Quote = {
  customer_id: string;
  next_followup_at: string | null;
  product_interest: string | null;
};
export type Sent = SmsReceipt & {
  created_at: string;
  customer_id: string | null;
  source: string | null;
};
export type Row = Person & {
  date: string | null;
  last?: Last;
  quote?: Quote;
  sent?: Sent;
  promise: boolean;
  due: boolean;
  overdue: boolean;
  scheduled: boolean;
};

function key(text: string) {
  return normalizeSearchText(text)
    .replace(/ى/g, "ی")
    .replace(/[\s\u200c()+-]/g, "");
}

export function matchesPerson(person: Person, query: string) {
  const q = key(query);
  return Boolean(
    q && (key(person.name).includes(q) || key(person.phone ?? "").includes(q)),
  );
}

// Histories are ordered oldest first. Only the latest event controls the reminder.
export function makeDesk(
  people: Person[],
  history: Last[],
  opportunities: Quote[],
  messages: Sent[],
  today: string,
): Row[] {
  const lastById = new Map(history.map((f) => [f.customer_id, f]));
  const quoteById = new Map(opportunities.map((q) => [q.customer_id, q]));
  const smsById = new Map(
    messages
      .filter(
        (m) =>
          m.source === "prospect_intro" ||
          m.source === "customer" ||
          m.source === "quote",
      )
      .map((m) => [m.customer_id, m]),
  );
  return people
    .map((person) => {
      const last = lastById.get(person.id);
      const quote = quoteById.get(person.id);
      const sent = smsById.get(person.id);
      const promise = last?.desk_result === "promise";
      const timestamp = quote?.next_followup_at ?? person.next_followup_at;
      const date = timestamp ? tehranDateKey(new Date(timestamp)) : null;
      // Do not turn a delivery problem or an automated CRM receipt into a call.
      const manual =
        last &&
        sent &&
        (last.desk_result || last.channel !== "sms") &&
        Date.parse(last.followup_at) >= Date.parse(sent.created_at);
      const uncertain =
        sent &&
        !manual &&
        receiptState(sent) !== "delivered" &&
        !quote &&
        (sent.source === "prospect_intro" ||
          (last?.channel === "sms" && !last.desk_result));
      const hidden =
        person.daily_sms_hidden_through &&
        person.daily_sms_hidden_through >= today;
      const scheduled = !!(date || quote) && !uncertain && !hidden;
      return {
        ...person,
        last,
        quote,
        sent,
        date,
        promise,
        scheduled,
        due: scheduled && (!date || date <= today),
        overdue: scheduled && !!date && date < today,
      };
    })
    .sort(
      (a, b) =>
        Number(b.due) - Number(a.due) ||
        Number(b.promise) - Number(a.promise) ||
        Number(!!b.quote) - Number(!!a.quote) ||
        (a.date ?? "9999").localeCompare(b.date ?? "9999") ||
        a.name.localeCompare(b.name, "fa"),
    );
}
