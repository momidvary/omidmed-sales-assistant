"use client";

import DeliveryStatusRefresh from "@/components/sms/delivery-status-refresh";
import SingleSmsComposer from "@/components/sms/single-sms-composer";

import type { ReceiptRange } from "@/lib/sms/follow-up";

export default function SmsCenter({
  range,
  introductions,
  showRefresh,
}: {
  range: ReceiptRange;
  introductions: boolean;
  showRefresh: boolean;
}) {
  return (
    <>
      <SingleSmsComposer
        source="manual"
        defaultText="پیام آزمایشی از دستیار فروش امیدمِد"
      />
      {showRefresh && (
        <DeliveryStatusRefresh range={range} introductions={introductions} />
      )}
    </>
  );
}
