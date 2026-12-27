import test from "node:test";
import assert from "node:assert/strict";
import { promotionHold, promotionHolds, blockedNotice, reviewNotice, guardFailure } from "../src/lib/sms/promotion-guard";
import type { DeliveryRow } from "../src/lib/sms/follow-up";

const mobile = "09120000000";
const now = Date.parse("2026-12-27T00:00:00Z");
const row: DeliveryRow = {id:"1",customer_id:null,recipient:"+989120000000",mode:"simple",
  retry_of:null,source:"customer",delivery_status:"rejected",request_success:false,provider_rec_id:null,
  created_at:new Date(now - 86400000).toISOString(),provider_status:"ارسال نشده (کد 11)"};

test("a confirmed block follows the mobile even on a reviewed retry or another profile",()=>{
  for (const provider_status of ["تأیید پشتیبانی، تبلیغات مسدود · ارسال نشده (کد 11)", "(کد 35)"]) {
    const holds = promotionHolds([{...row,provider_status}],now+90*86400000);
    assert.equal(promotionHold(holds,mobile,true),blockedNotice);
    assert.equal(promotionHold(holds,"09120000001"),null);
  }
});
test("code 11 alone is temporary, code 7 cannot be retried, unreadable history stops sending",()=>{
  const holds=promotionHolds([row],now);
  assert.equal(promotionHold(holds,mobile),reviewNotice);
  assert.equal(promotionHold(holds,mobile,true),null);
  assert.equal(promotionHold(promotionHolds([row],now+7*86400000),mobile),null);
  assert.ok(promotionHold(promotionHolds([{...row,provider_status:"کد خطا 7 (Ok)"}],now),mobile,true));
  assert.equal(promotionHold(null,mobile),guardFailure);
});
