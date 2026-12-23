import test from "node:test";
import assert from "node:assert/strict";
import { readyLeads, searchProspects } from "../src/app/sales/intro/queue";

const base = {
  id: "1", name: "كلينيك نيك‌آمد", city: "اهواز", province_resolved: "خوزستان",
  phone: "۰۹۱۲-۱۱۱ ۲۲۳۳", mobile: "09121112233", lead_stage: "new",
  intro: undefined, ready: true, lead_source: null, customer_code: null, daily_sms_hidden_through: null,
};
const previous = { ...base, id: "past", phone: "+98 913 123 4567", mobile: "09131234567", ready: false, lead_stage: "contacted" };
const incomplete = { ...base, id: "incomplete", mobile: null, phone: null, ready: false };

test("search matches Persian variants, combinations, partial numbers and international mobiles", () => {
  for (const q of ["نیک آمد", "نیکامد", "اهواز نیک", "خوزستان", "2233", "٠٩١٢", "+۹۸ ۹۱۲ ۱۱۱ ۲۲۳۳", "00989121112233"]) {
    assert.deepEqual(searchProspects([base], q), [base], q);
  }
  assert.deepEqual(searchProspects([previous], "۰۹۱۳۱۲۳۴۵۶۷"), [previous]);
  assert.deepEqual(searchProspects([base], "تهران"), []);
  assert.deepEqual(searchProspects([base], "+-"), []);
  assert.deepEqual(searchProspects([base], " "), [base]);
});

test("search covers later pages and prior contacts without making anyone eligible twice", () => {
  const others = Array.from({ length: 55 }, (_, i) => ({ ...base, name: "نمونه", id: String(i+10) }));
  const leads = searchProspects([...others, base, {...base, id:"same"}, previous, incomplete], "نیک");
  assert.deepEqual(leads.map(l => l.id), ["1", "same", "past", "incomplete"]);
  const queue = readyLeads({ leads, buyersByProvince: new Map(), contacted: () => false, failed:false,
    introductions:{rows:[],error:false} });
  assert.deepEqual(queue.map(l => l.id), ["1"]);
});
