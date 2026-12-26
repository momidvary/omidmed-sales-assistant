import assert from "node:assert/strict";
import test from "node:test";
import type { SupabaseClient } from "@supabase/supabase-js";
import { saveSmsResult } from "../src/lib/sms/save-result";
import { sendMultipleSms, sendPatternSms, SmsProviderError } from "../src/lib/sms/melipayamak";
import { patternItemsSummary, patternArgs, SMS_PATTERNS } from "../src/lib/sms/patterns";
import { draftSmsText } from "../src/lib/sales/sms-targets";

test("a sensitive invoice is summarized by merchandise rows even when the item would be truncated", () => {
  const product = "پروب واژينال";
  const items = [{product_name:"پد",quantity:20},{product_name:product,quantity:8},{product_name:"هزینه ارسال",quantity:1}];
  assert.equal(patternItemsSummary(items),"۲ ردیف کالا مطابق فاکتور");
  assert.doesNotMatch(draftSmsText("reorder","مشتری", product), /پروب/);
  const args = patternArgs(SMS_PATTERNS[0], {title:"خانم",lastName:"الف",invoice:"22",items:product,amount:"10"});
  assert.ok("error" in args);
});

test("incomplete, duplicated and contradictory receipt lists cannot authorize a retry or claim delivery", async t => {
  const saved = {...process.env};
  t.after(() => {process.env = saved;});
  process.env.MELIPAYAMAK_API_TOKEN = "test";
  delete process.env.MELIPAYAMAK_PANEL_API_KEY;
  const replies = [[12345],[12345,12345],[12345,null],[12345,"bad"],[12345,23456]];
  const mocked = t.mock.method(globalThis, "fetch", async () => new Response(JSON.stringify({
    recIds: replies.shift(), success: replies.length ? true : [true],
  })));
  const uncertain = (e: unknown) => e instanceof SmsProviderError && e.ambiguous;
  for(let i=0;i<5;i++) await assert.rejects(sendMultipleSms({sender:"50000",to:["a","b"],text:["a","b"]},true),uncertain);
  mocked.mock.mockImplementation(async () => new Response('{"recId":12345,"success":false}'));
  await assert.rejects(sendPatternSms({bodyId:1,to:"a",args:[]}),uncertain);
  assert.equal(mocked.mock.callCount(),6);
});

test("retry only a guarded receipt update after database connection loss", async () => {
  let writes = 0;
  const filters: Record<string,unknown> = {};
  const db = { from: () => ({
    update(){writes++;return this;},
    eq(k:string,v:unknown){filters[k]=v;return this;},
    is(k:string,v:unknown){filters[k]=v;return this;},
    select(){return this;},
    async maybeSingle(){ if(writes===1) throw Error();return {data:{id:"msg"}};}
  }) } as unknown as SupabaseClient;
  assert.ok(await saveSmsResult(db,"team","msg",{success:true,recId:"4662499925923434660",status:"ok"}));
  assert.equal(writes,2);
  assert.deepEqual(filters,{owner_id:"team",id:"msg",provider_rec_id:null,delivery_status:"unknown",request_success:false});
  assert.equal(await saveSmsResult(db,"team","msg",{success:true,recId:"7",status:"Ok"}),false);
  assert.equal(writes,2);
});

test("one console recipient uses simple with a scalar destination and keeps the full ID", async t => {
  const saved = {...process.env};
  t.after(() => {process.env = saved;});
  process.env.MELIPAYAMAK_API_TOKEN = "test";
  delete process.env.MELIPAYAMAK_PANEL_API_KEY;
  const {sendTrackedSms} = await import("../src/lib/sms/melipayamak");
  const mock = t.mock.method(globalThis, "fetch", async (url:string, init:RequestInit) => {
    assert.match(url, /\/send\/simple\/test$/);
    assert.deepEqual(JSON.parse(String(init.body)),{from:"50000",to:"09121234567",text:"test"});
    return new Response('{"recId":4662499925923434660,"status":"عملیات موفق"}');
  });
  assert.equal((await sendTrackedSms({sender:"50000",to:"09121234567",text:"test"})).recId,"4662499925923434660");
  assert.equal(mock.mock.callCount(),1);
});
