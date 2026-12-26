import test from "node:test";
import assert from "node:assert/strict";
import { observedPrecision, type CoverageSnapshot } from "../src/lib/sales-coverage";
import { inferPackLines, identifyProducts, INFERRED_PACK, needlePackSize, productFamily } from "../src/lib/sales/reorder-unit";
import { predictNeed, purchaseLikelihood, reorderPriority, type NeedPrediction } from "../src/lib/sales/purchase-timing";
import { exclusionReason, type TargetCustomer } from "../src/lib/sales/sms-targets";

const now = new Date("2026-10-10T12:00:00Z");
const ago = (days:number) => new Date(+now - days * 86400000).toISOString().slice(0,10);
const line = (age:number, articleCode:string, quantity:number, product = "کالا", invoiceId=String(age)) =>
  ({invoiceId,date:ago(age),product,articleCode,quantity});
const pack = (age:number) => [
  line(age,age===30 ? "0103001" : "0101001", 200), line(age,"0202001",100), line(age,"0301001",100),
];

test("repeated complete invoices infer packs, never a loose bag, split order or future order", () => {
  const items = [90,60,30].flatMap(pack);
  const prediction = predictNeed({now,items:[...items,line(1,"0301001",100),line(-1,"0101001",50)],invoiceDates:items.map(x=>x.date)});
  assert.equal(prediction?.productKey,INFERRED_PACK);
  assert.equal(prediction?.daysToDue,0);
  assert.equal(prediction?.intervals,2);
  assert.equal(prediction?.activeDays,2);
  assert.equal(inferPackLines(identifyProducts([...items,line(2,"0101001",10)])).some(x=>x.key===INFERRED_PACK),false);
  const split = items.map((x,i) => i===1 ? {...x,invoiceId:"split"} : x);
  assert.equal(inferPackLines(identifyProducts(split)).some(x=>x.key===INFERRED_PACK),false);
  const unit = {label:"پد",parts:[{quantity:1,keys:["sku:0101001","sku:0103001"]}]};
  assert.equal(predictNeed({now,items,invoiceDates:[],unit})?.product,"پد");
});

test("needle quantity uses known contents only, ignoring size, and cables never replace electrodes", () => {
  assert.equal(needlePackSize("نیدل ۳۵*۱۰۰"),null);
  assert.equal(needlePackSize("نیدل ۳۵*۱۰۰ پانصد عددی"),500);
  assert.equal(needlePackSize("نیدل ۱۰۰۰ عددی"),1000);
  const groups = [line(90,"0401001",1,"نیدل هزار تایی"),line(60,"0413001",10,"نیدل صدعددی")];
  const next = (name:string) => predictNeed({now,items:[...groups,line(30,"0401001",2,name)],invoiceDates:groups.map(x=>x.date).concat(ago(30))})!;
  assert.equal(next("بسته ۱۰۰۰ عددی").intervalDays,42);
  assert.equal(next("سایز ۳۵*۱۰۰").intervalDays,30);
  assert.equal(productFamily("sku:1201001"),null);
  assert.equal(productFamily("sku:1202001"),null);
  assert.equal(productFamily("sku:1201008")?.key,"sku:1201008");
});

test("a missed past product cannot mask another approaching its order point", () => {
  const items=[90,70,50].map(n=>line(n,"0101001",200)).concat([100,65,30].map(n=>line(n,"0202001",100)));
  const x = predictNeed({now,items,invoiceDates:items.map(i=>i.date)});
  assert.equal(x?.productKey,"family:02");
  assert.equal(x?.daysToDue,5);
});

test("recent activity, repeat error and a new invoice matter more than the size of one invoice", () => {
  const x:NeedPrediction={basis:"product",product:"پد",regular:true,daysSinceLast:28,intervalDays:30,
    daysToDue:2,progress:28/30,intervals:5,errorDays:3,activeDays:3,recentPurchases:6};
  assert.equal(purchaseLikelihood(x),"high");
  assert.notEqual(purchaseLikelihood({...x,errorDays:null}),"high");
  assert.notEqual(purchaseLikelihood({...x,basis:"cycle"}),"high");
  assert.notEqual(purchaseLikelihood({...x,activeDays:0}),"high");
  assert.ok(reorderPriority(x)>reorderPriority({...x,errorDays:20}));
  const buyer={status:"active",days_since_last_purchase:1} as TargetCustomer;
  const last={lastContactAt:null,lastSmsAt:null};
  assert.equal(exclusionReason(buyer,last,true,now,"reorder",x),"خرید تازه");
  assert.equal(exclusionReason(buyer,last,true,now,"scheduled",x),null);
});

test("first list per day, each buyer once per week, day 1 through 7 and complete windows only", () => {
  const v=(days:number,id:string,hr:string):CoverageSnapshot=>({day:ago(days),at:ago(days)+"T"+hr+":00:00Z",items:[{customerId:id}]});
  const snapshots=[v(10,"late","11"),v(10,"a","08"),v(9,"a","08"),v(8,"b","08"),v(7,"c","08")];
  const invoice=(days:number,id:string)=>({id:id+days,customer_id:id,invoice_date:ago(days),total_amount:100});
  const invoices=[invoice(10,"a"),invoice(3,"a"),invoice(8,"b"),invoice(0,"b"),invoice(6,"c")];
  const result=observedPrecision(snapshots,invoices,ago(10),ago(4),ago(0));
  assert.deepEqual(result,{buyers:1,evaluated:2,pending:1,days:4});
  assert.equal(observedPrecision(snapshots,[],ago(10),ago(4),ago(0)).evaluated,0);
});

test("stale daily lists cannot resend after another tab sent or an invoice arrived", async () => {
  const {staleDailySelection} = await import("../src/lib/sms/daily-dismissals");
  const check = (sms: string | null, bought: boolean, fail=false, refused=false) => {
    const db = {from(table:string){
      let rows = table === "sms_messages" ? (sms ? [{client_request_id:sms}] : []) : (bought ? [{id:1}] : []);
      return {select(){return this;},eq(){return this;},or(){return this;},gt(){return this;},order(){return this;},
        gte(){return this;},
        like(field:string, pattern:string){
          assert.equal(field,"provider_status");
          assert.equal(pattern,"%(کد 11)");
          rows=refused?[{id:2}]:[];
          return this;
        },
        limit(){return {data:rows,error:fail};}};
    }} as unknown as Parameters<typeof staleDailySelection>[0];
    return staleDailySelection(db,"owner","buyer","09120000000","same",now);
  };
  assert.equal(await check("same",false),null);
  assert.equal((await check(null,false,false,true))?.code,"SMS_REJECTED_11");
  assert.equal((await check("other",false))?.status,409);
  assert.equal((await check(null,true))?.status,409);
  assert.equal((await check(null,false,true))?.status,503);
});
