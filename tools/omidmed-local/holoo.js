const origin = "https://omidmed-sales-assistant.vercel.app";
const el = (id) => document.getElementById(id);
const result = el("history"),
  number = el("mobile"),
  button = el("lookup");
let active = null;

function reset() {
  active?.abort();
  active = null;
  result.replaceChildren();
  button.disabled = false;
}
function clear() {
  reset();
  number.value = "";
}
number.addEventListener("input", reset);
el("forget").addEventListener("click", clear);
el("reset").addEventListener("click", clear);
el("holoo").addEventListener("toggle", () => {
  if (!el("holoo").open) clear();
});
window.addEventListener("pagehide", clear);

function add(tag, text) {
  const row = document.createElement(tag);
  row.textContent = text;
  result.append(row);
  return row;
}
function link(path, text) {
  const a = add("a", text);
  a.href = origin + path;
  a.target = "_blank";
  a.rel = "noreferrer";
  return a;
}
function login() {
  result.textContent =
    "ابتدا در همین کروم با حساب مدیر یا فروشنده وارد شوید و دوباره استعلام بگیرید. ";
  link("/", "ورود به امیدمد");
}
function display(data) {
  result.replaceChildren();
  if (
    !Array.isArray(data.purchases) ||
    !/^[a-f0-9-]{36}$/i.test(data.customerId)
  )
    throw Error();
  add("strong", [data.name, data.city].filter(Boolean).join(" · "));
  if (!data.purchases.length)
    add("p", "فاکتور فروش معتبر در داده‌های منتقل‌شده پیدا نشد.");
  for (const sale of data.purchases) {
    const date = new Date(sale.date + "T12:00:00Z").toLocaleDateString(
      "fa-IR",
      { timeZone: "Asia/Tehran" },
    );
    add("div", "خرید " + date);
    for (const item of sale.products)
      add(
        "div",
        item.name + " × " + Number(item.quantity).toLocaleString("fa-IR"),
      );
    if (!sale.products.length) add("p", "قلم قابل نمایش ندارد.");
  }
  add(
    "p",
    "تا سه فاکتور آخر و شش قلم در هر فاکتور، طبق آخرین انتقال از هلو. قیمت روز و موجودی را جداگانه بررسی کنید.",
  );
  link("/customers/" + data.customerId, "پروندهٔ مشتری");
  add("span", " · ");
  link("/sales/trust?customer=" + data.customerId, "کیفیت و ارسال");
}
el("holooForm").onsubmit = async (e) => {
  e.preventDefault();
  reset();
  const mobile = number.value
    .trim()
    .replace(/[۰-۹٠-٩]/g, (d) =>
      String(d.charCodeAt(0) - (d.charCodeAt(0) > 1750 ? 1776 : 1632)),
    )
    .replace(/[ ()-]/g, "");
  if (!/^(?:0|0098|\+?98)?9[0-9]{9}$/.test(mobile)) {
    result.textContent = "یک شمارهٔ موبایل کامل وارد کنید.";
    return;
  }
  const current = new AbortController();
  active = current;
  button.disabled = true;
  result.textContent = "در حال بررسی…";
  let timer;
  try {
    const granted = await chrome.permissions.request({
      origins: [origin + "/*"],
    });
    if (active !== current) return;
    if (!granted) {
      result.textContent =
        "بدون اجازهٔ دسترسی به سایت امیدمد، استعلام ممکن نیست.";
      return;
    }
    timer = setTimeout(() => current.abort(), 15000);
    const response = await fetch(origin + "/api/sales/holoo", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ mobile }),
      credentials: "include",
      redirect: "manual",
      cache: "no-store",
      referrerPolicy: "no-referrer",
      signal: current.signal,
    });
    if (active !== current) return;
    if (
      response.type === "opaqueredirect" ||
      [401, 403].includes(response.status)
    )
      return login();
    if (!response.headers.get("content-type")?.includes("application/json"))
      throw Error();
    const data = await response.json();
    if (active !== current) return;
    if (response.ok) return display(data);
    if (["ambiguous", "missing"].includes(data.error)) {
      result.textContent =
        data.error === "ambiguous"
          ? "شماره مشترک یا اطلاعات ناسازگار است. "
          : "پروندهٔ یکتا با این شماره در هلو پیدا نشد. ";
      link("/sales/desk", "بررسی دستی در میز فروش");
      return;
    }
    throw Error();
  } catch {
    if (active === current)
      result.textContent =
        "استعلام انجام نشد. اتصال، ورود به امیدمد و دسترسی افزونه را بررسی کنید.";
  } finally {
    clearTimeout(timer);
    if (active === current) {
      button.disabled = false;
      active = null;
    }
  }
};
