import { normalizeIranMobile } from "../sms/melipayamak";
import { privateItem } from "../sms/patterns";
import { isServiceLine } from "../products/service-lines";
import { persianLetters } from "../search/normalize";

export function lookupMobile(value: unknown) {
  if (
    typeof value !== "string" ||
    value.length > 32 ||
    !/^\+?[۰-۹٠-٩0-9 ()-]+$/.test(value.trim())
  )
    return null;
  return normalizeIranMobile(value);
}
type Item = {
  invoice_id: string;
  product_name: string;
  quantity: number;
  line_total: number;
};
export function recentPurchases(
  sales: { id: string; invoice_date: string }[],
  items: Item[],
) {
  return sales.map((s) => {
    const products = items
      .filter(
        (i) =>
          i.invoice_id === s.id &&
          i.quantity > 0 &&
          i.line_total > 0 &&
          !!i.product_name &&
          !isServiceLine(i.product_name) &&
          !privateItem(i.product_name) &&
          !/[0-9۰-۹٠-٩]{8}|@|https?:/.test(i.product_name),
      )
      .slice(0, 6)
      .map((i) => ({
        name: persianLetters(i.product_name).trim().slice(0, 100),
        quantity: Number(i.quantity),
      }));
    return { date: s.invoice_date, products };
  });
}
