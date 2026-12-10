export const INTRO_SMS_LIMIT = 1500;

export const SUGGESTED_INTRO_SMS =
  "پد و ملحفه را جدا سفارش می‌دهید؟ برای قیمت پک کلینیک، به واتس‌اپ امیدمد بنویسید «پک»\nhttps://wa.me/989022594880";

export type TemplateResult = {
  status: "idle" | "saved" | "error";
  text: string;
};
