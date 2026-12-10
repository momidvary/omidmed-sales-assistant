export const INTRO_SMS_LIMIT = 1500;

const whatsapp = "https://wa.me/989022594880";

export const PAD_INTRO_SMS = [
  "پد چینی یک‌رو چرم جفتی ۳۸ هزار تومان",
  "اسپانیایی یک‌رو چرم جفتی ۴۰ هزار، پد فرانسوی جفتی ۵۰ هزار و الکترود چسبی ۵×۵ جفتی ۱۷۰ هزار تومان.",
  "برای سفارش، در واتس‌اپ امیدمد بنویسید «پد»",
  whatsapp,
].join("\n");

export const INTRO_OFFERS = [
  { label: "پد و الکترود", text: PAD_INTRO_SMS },
  {
    label: "ملحفه رنگی",
    text: [
      "ملحفه ۳۸ گرمی عددی ۵۷ هزار تومان و ۴۰ گرمی عددی ۶۴ هزار تومان.",
      "اندازه ۸۰×۲۰۰ سانتی‌متر، با بسته‌بندی تکی وکیوم در نایلون. همه رنگ‌ها موجود است.",
      "برای انتخاب رنگ، در واتس‌اپ امیدمد بنویسید «ملحفه»",
      whatsapp,
    ].join("\n"),
  },
];

export type TemplateResult = {
  status: "idle" | "saved" | "error";
  text: string;
};
