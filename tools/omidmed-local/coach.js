import { freight, qualityQuestion } from "./guidance.js";
const el = (id) => document.getElementById(id);
function guide() {
  const shipping = freight(el("amount").value);
  el("freight").textContent = shipping
    ? shipping.hint + " " + shipping.message
    : el("amount").value.trim()
      ? "مبلغ را به تومان کامل بنویسید."
      : "فقط خرید بیشتر از ۲۰ میلیون تومان ارسال رایگان دارد.";
  el("quality").textContent = qualityQuestion(el("kind").value);
}
el("amount").oninput = guide;
el("kind").onchange = guide;
el("reset").addEventListener("click", () => {
  el("amount").value = "";
  el("kind").selectedIndex = 0;
  guide();
});
guide();
