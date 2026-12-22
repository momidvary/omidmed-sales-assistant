import test from "node:test";
import assert from "node:assert/strict";
import { deskMobile, makeDesk, matchesPerson, parseDeskInput, type Person, type Last } from "../src/lib/sales/desk";
import { deliveryReport, failureHint, hasLink, retryAllowed, withoutLinks, type DeliveryRow } from "../src/lib/sms/follow-up";
import { readyLeads } from "../src/app/sales/intro/queue";

const day = "2026-12-20";
const person:Person = { id:"customer",name:"كلينيك اميد",phone:"09120000000",city:null,status:"prospect",
  updated_at:"2026-12-18T10:00:00Z",daily_sms_hidden_through:null,next_followup_at:"2026-12-19T20:30:00Z" };
const sms:DeliveryRow = {id:"msg",customer_id:person.id,recipient:person.phone!,source:"prospect_intro",mode:"simple",
  provider_rec_id:"1234567890123456789",delivery_status:"accepted",request_success:true,provider_status:"نامشخص (کد 100)",
  created_at:"2026-12-18T11:00:00Z",retry_of:null};
const reply: Last = {customer_id:person.id,desk_result:"promise",notes:null,followup_at:"2026-12-19T10:30:00Z",
  channel:"sms",outcome:"follow_up_later"};

test("delivery percentage includes all requests and separates blocked from retry candidates",()=>{
  const blocked = {...sms,delivery_status:"undelivered",provider_status:"مسدود (کد 35)"};
  const items = [sms,blocked,{...sms,delivery_status:"delivered"},{...sms,provider_rec_id:null},
    {...sms,delivery_status:"undelivered",provider_status:"نرسیده (کد 2)"}];
  const report=deliveryReport(items);
  assert.equal(report.awaiting,2);
  assert.equal(report.blocked,1);
  assert.equal(report.failed,1);
  assert.equal(report.confirmedPercent,20);
  assert.equal(deliveryReport([]).confirmedPercent,null);
  assert.equal(retryAllowed(blocked,Date.parse(day)),false);
  assert.equal(retryAllowed(sms,Date.parse(day)),false);
  assert.match(failureHint(sms),/ممکن است پیام رسیده باشد/);
  assert.equal(hasLink("wa.me/989120000000"),true);
  assert.equal(hasLink("bit.ly/demo"),true);
  assert.equal(withoutLinks("واتس‌اپ https://wa.me/989120000000"),"واتس‌اپ 09120000000");
});
test("no task generated from unconfirmed or blocked introduction, real response overrides uncertainty",()=>{
  for (const delivery_status of ["unknown","accepted","undelivered","failed","rejected"]) {
    assert.equal(makeDesk([person],[],[],[{...sms,delivery_status}],day)[0].scheduled,false);
  }
  const [row] = makeDesk([person],[reply],[],[sms],day);
  assert.equal(row.due,true);
  assert.equal(row.overdue,false);
  assert.equal(row.promise,true);
  assert.equal(makeDesk([person],[],[],[{...sms,delivery_status:"delivered"}],day)[0].due,true);
  assert.equal(makeDesk([{...person,daily_sms_hidden_through:"infinity"}],[reply],[],[],day)[0].due,false);
});
test("deduplicate customer tasks, prioritize purchase promises and respect Tehran midnight",()=>{
  const second = {...person,id:"second",next_followup_at:"2026-12-19T20:29:59Z"};
  const third = {...person,id:"third",next_followup_at:"2026-12-20T20:30:00Z"};
  const quote = {customer_id:second.id,next_followup_at:second.next_followup_at,product_interest:"پد"};
  const rows=makeDesk([second,third,person],[reply],[quote,quote],[],day);
  assert.deepEqual(rows.map(r=>r.id),["customer","second","third"]);
  assert.equal(rows[1].overdue,true);
  assert.equal(rows[2].due,false);
  assert.equal(matchesPerson(person,"۰۹۱۲-۰۰۰۰۰۰۰"),true);
  assert.equal(matchesPerson(person,"کلینیک امید"),true);
  assert.equal(matchesPerson(person,"  "),false);
});
test("result validation and the channel stored for a real inbound message",()=>{
  assert.equal(parseDeskInput("stock","bale","31","۶۰۰ پک")?.note,"هنوز موجودی دارد · بله · ۶۰۰ پک");
  assert.equal(parseDeskInput("bought","phone","7","")?.days,null);
  assert.equal(parseDeskInput("price","whatsapp","1","")?.days,1);
  for (const day of ["0","-1","1.2","366","NaN"]) assert.equal(parseDeskInput("later","phone",day,""),null);
  assert.equal(parseDeskInput("constructor","phone","1",""),null);
  assert.equal(parseDeskInput("price","constructor","1",""),null);
});
test("the two sales pages share a deduplicated ready queue, with no daily sending cap",()=>{
  const lead = {...person, daily_sms_hidden_through:null, city:"تهران", province_resolved:"تهران", lead_source:null,
    lead_stage:"new", customer_code:null, mobile:person.phone, intro:undefined,ready:true};
  const leads = [lead,{...lead,id:"twin"},{...lead,id:"manual",mobile:"09120000001",customer_code:"MANUAL-1"},
    {...lead,id:"hidden",mobile:"09120000003",ready:false}];
  const queued = readyLeads({leads,buyersByProvince:new Map(),contacted:()=>false,failed:false,
    introductions:{rows:[],error:false}});
  assert.deepEqual(queued.map(r=>r.id),["manual","customer"]);
});

test("new conversations require one complete mobile and find existing imported numbers", () => {
  for (const q of ["+۹۸ ۹۱۲ ۰۰۰ ۰۰۰۰", "00989120000000", "۰۹۱۲-۰۰۰۰۰۰۰","٩١٢٠٠٠٠٠٠٠"]) {
    assert.equal(deskMobile(q),person.phone);
    assert.equal(matchesPerson(person,q),true);
    assert.equal(matchesPerson({...person,phone:"021-55555555 | +98 912 000 0000"},q),true);
    assert.equal(matchesPerson({...person,phone:null,normalized_phone:person.phone},q),true);
  }
  for(const q of ["", "02111111111", "0912", "id:09120000000", "09120000000/09121234567", "091200000000"])
    assert.equal(deskMobile(q), null);
});

test("an SMS receipt after a promise cannot erase the seller's reminder or revive a closed one",()=>{
  const promise = {...reply,next_followup_at:person.next_followup_at};
  const ack:Last = {...reply,desk_result:null,notes:"SMS accepted by provider",followup_at:"2026-12-19T13:00:00Z"};
  const pending = {...sms,source:"customer",created_at:ack.followup_at};
  const row=makeDesk([person],[promise,ack],[],[pending],day)[0];
  assert.equal(row.due,true);
  assert.equal(row.promise,true);
  assert.equal(row.last,promise);
  assert.equal(row.sent,pending);
  assert.equal(makeDesk([{...person,next_followup_at:null}],[promise,ack],[],[pending],day)[0].due,false);
  const closed:Last={...ack,channel:"whatsapp",notes:"خرید",desk_result:"bought"};
  assert.equal(makeDesk([person],[promise,closed,ack],[],[pending],day)[0].promise,false);
});
