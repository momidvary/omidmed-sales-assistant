import test from "node:test";
import assert from "node:assert/strict";
import { conversionReport,inboundTag } from "../src/lib/sales/conversion";
import { parseDeskInput,type Last } from "../src/lib/sales/desk";
import { nextWeekEvidence } from "../src/lib/sales/purchase-timing";

const now = new Date("2026-12-27T08:30:00Z");
const inbound: Last = {customer_id:"a",followup_at:"2026-12-10T12:00:00Z",channel:"other",
  desk_result:"price",outcome:"requested_price",notes:"قیمت خواست · ایتا · "+inboundTag};
function invoice(d:string,id="a"){
  return {customer_id:id,invoice_date:d.slice(0,10),holo_creation_at:d};
}
test("a real invoice after the conversation counts only once even with multiple contacts",()=>{
  assert.equal(parseDeskInput("price","eitaa","1","پد")?.channel,"other");
  const x = conversionReport([inbound,{...inbound,followup_at:"2026-12-12T10:00:00Z"},
    {...inbound,followup_at:"2026-12-25T10:00:00Z"}],
    [invoice("2026-12-10T12:01:00Z"),invoice("2026-12-10T16:00:00Z"),invoice("2026-12-26T14:00:00Z","other")],now);
  assert.deepEqual(x.byChannel,[{channel:"ایتا",total:2,evaluated:1,converted:1,pending:1}]);
});
test("no attribution to pre-existing invoices, later follow-ups, provider notices or manual claims",()=>{
  const x = conversionReport([{...inbound,notes:null},inbound,{...inbound,customer_id:"b",desk_result:null}],
    [invoice("2026-12-10T11:59:59Z"),invoice("2026-12-17T12:00:01Z"),invoice("2026-12-11T12:01:00Z","b")],now);
  assert.equal(x.total,1);
  assert.equal(x.converted,0);
  assert.equal(x.evaluated,1);
});
test("only completed intervals longer than the current elapsed time supply evidence",()=>{
  assert.deepEqual(nextWeekEvidence(["2026-10-01","2026-10-04","2026-10-04","2026-10-15","2026-11-10","2026-11-16"],"2026-11-15"),{hits:1,comparable:2});
});
