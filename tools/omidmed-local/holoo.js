const el = (id) => document.getElementById(id);
const result = el("history"),
  number = el("mobile"),
  button = el("lookup");
function clear() {
  number.value = "";
  result.textContent = "";
}
el("forget").addEventListener("click", clear);
el("reset").addEventListener("click", clear);
number.addEventListener("input", () => (result.textContent = ""));
el("holooForm").onsubmit = async (e) => {
  e.preventDefault();
  const mobile = number.value
    .trim()
    .replace(/[۰-۹٠-٩]/g, (d) =>
      String(d.charCodeAt(0) - (d.charCodeAt(0) > 1750 ? 1776 : 1632)),
    )
    .replace(/[ ()\u200e\u200f\u200c\u00a0-]/g, "")
    .replace(/^(?:0098|\+?98)(?=9)/, "0")
    .replace(/^(9\d{9})$/, "0$1");
  if (!/^09\d{9}$/.test(mobile)) {
    result.textContent = "یک شمارهٔ کامل موبایل وارد کنید.";
    return;
  }
  button.disabled = true;
  result.textContent = "در حال باز کردن تب خریدهای هلو…";
  try {
    const response = await chrome.runtime.sendMessage({
      type: "openHoloo",
      mobile,
    });
    if (!response?.ok) throw Error();
    clear();
    result.textContent = "نتیجه را در تب امیدمد ببینید.";
  } catch {
    result.textContent =
      "تب باز نشد. از «استعلام مستقیم در امیدمد» استفاده کنید.";
  } finally {
    button.disabled = false;
  }
};
