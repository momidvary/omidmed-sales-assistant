const $ = (id) => document.getElementById(id);
let session,
  turn,
  sales,
  tab,
  via,
  editing,
  rows = [],
  running = false,
  limit = 15;
const notify = (text) => ($("notice").textContent = text);
const fa = (n) => n.toLocaleString("fa-IR");
const field = (key, t) => ($(key).value = t);
for (const name of Object.values(services))
  $("via").add(new Option(name, name));
function edit(x) {
  editing = x?.id;
  $("advice").hidden = true;
  field("via", x?.channel || via || "واتساپ");
  $("via").disabled = !!x;
  field("question", x?.question || "");
  field("reply", x?.reply || "");
  field("result", x?.result || "open");
  $("heading").textContent = x ? "بازبینی نمونه" : "نمونهٔ کاری تازه";
  $("matches").replaceChildren();
  notify("");
  window.scrollTo(0, 0);
}
function display() {
  $("samples").replaceChildren();
  $("count").textContent =
    fa(rows.filter((x) => !x.approved).length) +
    " در انتظار · " +
    fa(rows.length) +
    " کل";
  const list = rows.filter((x) =>
    (x.question + " " + x.reply + " " + x.channel).includes(
      $("search").value.trim(),
    ),
  );
  $("more").hidden = list.length <= limit;
  for (const x of list.slice(0, limit)) {
    const article = document.createElement("article");
    const btn = document.createElement("button"),
      del = document.createElement("button");
    article.textContent =
      x.channel +
      " · " +
      new Date(x.at).toLocaleDateString("fa-IR") +
      " · " +
      (x.evidence ? "فاکتور مرتبط هلو · " : "") +
      (x.approved
        ? "تأییدشده"
        : x.reply
          ? "پاسخ ثبت شد · در انتظار بازبینی"
          : "پاسخ ثبت نشده") +
      "\n" +
      x.question.slice(0, 110) +
      "\n";
    btn.textContent = "بازبینی";
    btn.className = "light";
    btn.onclick = () => edit(x);
    del.textContent = "حذف";
    del.className = "danger";
    del.onclick = async () => {
      if (confirm("این نمونه حذف شود؟")) {
        await send({ type: "remove", id: x.id });
        if (x.id === editing) edit();
      }
    };
    article.append(btn, " ");
    if (!x.approved && !x.reply && !x.private && x.channel === "واتساپ") {
      const recover = document.createElement("button");
      recover.textContent = "یافتن پاسخ در همین چت";
      recover.onclick = () => recoverAnswer(x);
      article.append(recover, " ");
    }
    article.append(del);
    $("samples").append(article);
  }
}
async function recoverAnswer(sample) {
  if (!running || via !== "واتساپ")
    return notify(
      "همان گفت‌وگوی کاری را در واتساپ وب باز کنید، ثبت را روشن کنید و دوباره این دکمه را بزنید.",
    );
  if (
    !confirm(
      "این نمونه برای همین مخاطب است؟ با اطلاع طرفین، برای پیدا کردن پاسخ تا ۳۰ پیام آخرِ بارگذاری‌شده در همین چت بررسی می‌شود.",
    )
  )
    return;
  try {
    const [{ result }] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: (request) =>
        globalThis.omidmedWatcher("recover", undefined, undefined, request),
      args: [{ session, question: sample.question }],
    });
    if (result?.error === "inactive")
      return notify("ثبت متوقف شده یا چت تغییر کرده است.");
    if (!result?.reply)
      return notify(
        result?.error === "ambiguous"
          ? "سؤال یکتا پیدا نشد. سؤال و جواب را در همین چت روی صفحه بیاورید یا پاسخ را در بازبینی وارد کنید."
          : "پاسخ متنی قابل تفکیک و غیرحساس پیدا نشد. از بازبینی استفاده کنید.",
      );
    if (!(await send({ type: "list", session }))) return;
    const latest = rows.find((x) => x.id === sample.id);
    if (!latest || latest.approved || latest.question !== sample.question)
      return notify("نمونه تغییر کرده است. دوباره فهرست را بررسی کنید.");
    edit(latest);
    if (!latest.reply) field("reply", redact(result.reply));
    $("reply").scrollIntoView({ block: "center" });
    notify(
      latest.reply
        ? "پاسخ قبلاً ثبت شده است."
        : "پاسخ پیدا شد. مخاطب و متن را بررسی کنید و فقط اگر درست است «تأیید و ذخیره» را بزنید.",
    );
  } catch {
    notify("دسترسی به همین چت ممکن نشد. از بازبینی استفاده کنید.");
  }
}
async function send(msg) {
  try {
    const res = await chrome.runtime.sendMessage(msg);
    if (!res?.ok) throw Error();
    rows = res.rows;
    if (msg.session === session) {
      sales = res.sales;
      showLink();
    }
    display();
    return true;
  } catch {
    notify("تغییر ثبت نشد. فضای ذخیره‌سازی مرورگر را بررسی کنید.");
    return false;
  }
}
$("suggest").onclick = () => {
  offer();
  const results = similar(redact($("question").value), rows).filter(
    (x) => x.id !== editing,
  );
  const el = $("matches");
  el.textContent = results.length
    ? "نمونه‌های قبلی · قیمت و موجودی را دوباره بررسی کنید."
    : "هنوز نمونهٔ مشابه تأییدشده‌ای نداریم.";
  for (const x of results) {
    const a = document.createElement("article");
    a.textContent =
      (x.result === "won" ? "با اعلام فروشنده به فاکتور رسید" : "نمونهٔ قبلی") +
      "\n" +
      x.question +
      "\n" +
      x.reply;
    el.append(a);
  }
};
$("reset").onclick = () => edit();
$("search").oninput = () => {
  limit = 15;
  display();
};
$("more").onclick = () => {
  limit += 15;
  display();
};
$("save").onclick = async () => {
  const question = redact($("question").value),
    reply = redact($("reply").value);
  if (
    salesAdvisor.sensitive(question + " " + reply) ||
    question.includes("[خصوصی]") ||
    reply.includes("[خصوصی]")
  )
    return notify("این نمونه اطلاعات حساس دارد. ابتدا بخش خصوصی را حذف کنید.");
  if (!question || !reply) return notify("سؤال و پاسخ هر دو لازم‌اند.");
  const pending =
    running && !editing
      ? rows.find(
          (x) =>
            x.id === turn &&
            !x.reply &&
            x.question.replace(/\s+/g, " ") === question.replace(/\s+/g, " "),
        )
      : null;
  if (
    await send({
      type: "save",
      question,
      reply,
      id: editing || pending?.id,
      result: $("result").value,
      channel: $("via").value,
    })
  ) {
    edit();
    notify("ذخیره شد. از این نمونه برای پیشنهادهای محلی استفاده می‌شود.");
  }
};
$("export").onclick = () => {
  const ok = rows.filter((x) => x.approved && !x.private);
  if (!ok.length) return notify("هنوز نمونه‌ای تأیید نشده است.");
  if (!confirm("خروجی شامل متن نمونه‌هاست. فایل را در محل خصوصی نگه دارید."))
    return;
  const a = document.createElement("a");
  a.href = URL.createObjectURL(
    new Blob(
      [
        JSON.stringify(
          ok.map(({ question, reply, channel, result, at }) => ({
            question,
            reply,
            channel,
            result,
            at,
          })),
          null,
          2,
        ),
      ],
      { type: "application/json" },
    ),
  );
  a.download = "omidmed-examples.json";
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
};
$("clear").onclick = async () => {
  if (confirm("همهٔ نمونه‌های ذخیره‌شده پاک شوند؟ این کار قابل بازگشت نیست.")) {
    if (running) await watch("stop");
    await send({ type: "clear" });
    edit();
  }
};
async function watch(action, side = "") {
  try {
    await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      files: ["advisor.js", "watch.js"],
    });
    const [row] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: (a, s) => globalThis.omidmedWatcher(a, undefined, s),
      args: [action, side],
    });
    const chooseSide = row.result.reason === "side";
    $("sides").hidden = !chooseSide;
    $("watch").hidden = chooseSide;
    running = row.result.running;
    session = row.result.session;
    turn = row.result.turn;
    $("currentRow").hidden = running;
    $("bindRow").hidden = !running;
    if (running) {
      await send({ type: "list", session });
      if (!row.result.question && !editing) $("advice").hidden = true;
      if (row.result.question && !editing) {
        field(
          "question",
          salesAdvisor.sensitive(row.result.question)
            ? "[خصوصی]"
            : redact(row.result.question),
        );
        $("suggest").click();
      }
    } else {
      sales = undefined;
      $("advice").hidden = true;
      if (!chooseSide) $("current").checked = false;
    }
    $("status").textContent = running
      ? "ثبت نمونهٔ کاری روشن است"
      : "ثبت خودکار خاموش است";
    $("watch").textContent = running ? "توقف ثبت" : "شروع ثبت همین گفت‌وگو";
    $("watch").className = running ? "danger" : "";
    if (chooseSide) {
      notify("");
      $("sides").scrollIntoView({ block: "nearest" });
      return;
    }
    const explanations = {
      layout:
        "جای حباب پیام روشن نیست. پنجرهٔ واتساپ را بزرگ کنید و یک پیام کوتاه را روی صفحه بیاورید.",
      text: "پیام متنی قابل تفکیک پیدا نشد. یک پیام سادهٔ بدون نقل‌قول را روی صفحه بیاورید.",
      conflict:
        "سمت انتخابی با تیک ارسال واتساپ سازگار نیست. دوباره شروع کنید و سمت پیام‌های تیک‌دار خودتان را انتخاب کنید.",
      changed: "چت تغییر کرد یا زمان انتخاب تمام شد. دوباره شروع کنید.",
      panel:
        "صفحهٔ گفت‌وگو پیدا نشد. یک چت خصوصی را باز کنید و تا بارگذاری پیام‌ها صبر کنید.",
      group: "ثبت گروه، کانال و پیام همگانی فعال نیست.",
      identity:
        "شناسهٔ چت خصوصی تشخیص داده نشد. صفحهٔ پیام‌رسان را تازه کنید و دوباره امتحان کنید.",
      mixed:
        "چند شناسهٔ مخاطب روی صفحه دیده شد. پس از بارگذاری کامل چت دوباره امتحان کنید.",
      direction:
        "جهت پیام‌ها مشخص نیست. در چت خصوصی پیام متنی هر دو طرف را روی صفحه بیاورید.",
    };
    notify(
      !row.result.readable
        ? (explanations[row.result.reason] || "چت قابل تشخیص نیست.") +
            " برای روش دستی فقط متن تازه را انتخاب و افزونه را باز کنید." +
            (row.result.diagnostic ? " کد بررسی " + row.result.diagnostic : "")
        : row.result.sensitive
          ? "ثبت روشن است. پیام حساس کنار گذاشته شد و در نمونه‌ها ذخیره نشد."
          : row.result.skipped
            ? "ثبت روشن است. متن آخر از نقل‌قول یا رسانه جدا نشد. پیام تازهٔ بعدی ثبت می‌شود."
            : "",
    );
  } catch {
    notify("امکان دسترسی به این صفحه نیست. ثبت دستی در دسترس است.");
  }
}
for (const side of ["right", "left"]) {
  $(side).onclick = async () => {
    if (running || $("sides").hidden) return;
    await watch($("current").checked ? "includeLast" : "start", side);
  };
}
$("watch").onclick = async () => {
  if (
    !running &&
    !confirm(
      "این چت فقط کاری است و طرفین از ثبت نمونه برای آموزش فروش مطلع‌اند؟",
    )
  )
    return;
  await watch(
    running ? "stop" : $("current").checked ? "includeLast" : "start",
  );
};
async function init() {
  [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  via = service(tab?.url);
  $("site").textContent = via || "ثبت دستی";
  edit();
  await send({ type: "list" });
  if (!via) {
    $("holoo").open = true;
    return;
  }
  $("live").hidden = false;
  await watch("status");
  try {
    const [s] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: () => String(getSelection()).slice(0, 800),
    });
    if (
      s.result &&
      !salesAdvisor.sensitive(s.result) &&
      !$("question").value &&
      !editing
    ) {
      field("question", redact(s.result));
      offer();
    }
  } catch {
    notify("متن را در فرم وارد کنید.");
  }
}

function showLink() {
  $("unlink").hidden = !sales;
  $("bind").textContent = sales
    ? "تازه‌سازی خریدها و یادگیری"
    : "اتصال این چت به هلو";
  $("linked").textContent = sales
    ? "متصل به همین چت · " +
      ([...new Set(sales.flatMap((s) => s.products))].join("، ") ||
        "گروه کالای قابل تشخیص ندارد")
    : "";
}
function offer() {
  const q = $("question").value;
  const live =
    running &&
    !editing &&
    rows.some(
      (x) =>
        x.id === turn &&
        x.question.replace(/\s+/g, " ") === q.replace(/\s+/g, " ") &&
        !x.reply,
    );
  const prior = live
    ? rows.find(
        (x) =>
          x.session === session &&
          x.id !== turn &&
          !x.private &&
          x.at > Date.now() - 30 * 60000,
      )?.question
    : "";
  const picked = salesAdvisor.draft(
    q,
    rows.filter((x) => x.id !== editing && !x.private),
    live ? sales : undefined,
    prior,
  );
  $("advice").hidden = !picked;
  if (!picked) return;
  $("incoming").textContent = q.slice(0, 125);
  $("basis").textContent = live && sales ? "با سابقهٔ هلو" : "محلی";
  $("reason").textContent = picked.reason;
  $("draft").value = picked.text;
  $("draft").hidden = $("copyDraft").hidden = !picked.text;
  $("copyStatus").textContent = "";
}
$("question").oninput = () => ($("advice").hidden = true);
$("copyDraft").onclick = async () => {
  try {
    if (running && !editing) {
      const state = await liveState();
      if (
        state.session !== session ||
        state.turn !== turn ||
        !state.question ||
        redact(state.question) !== $("question").value
      ) {
        $("advice").hidden = true;
        return notify("پیام تغییر کرده است. افزونه را دوباره باز کنید.");
      }
    }
    await navigator.clipboard.writeText($("draft").value);
    $("copyStatus").textContent = "کپی شد. ارسال با شماست.";
  } catch {
    $("draft").select();
    $("copyStatus").textContent = "متن را دستی کپی کنید.";
  }
};
async function liveState(mobile) {
  const [result] = await chrome.scripting.executeScript({
    target: { tabId: tab.id },
    func: (m) => globalThis.omidmedWatcher("check", m),
    args: [mobile || ""],
  });
  return result.result;
}
// Runs in Chrome's isolated world, only inside an authenticated OmidMed tab.
// No cross-origin request, DOM reading, cookies, or extension-side credentials.
async function fetchSales(mobile) {
  if (location.origin !== "https://omidmed-sales-assistant.vercel.app")
    return null;
  const response = await fetch("/api/sales/holoo", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ mobile }),
    cache: "no-store",
    redirect: "error",
    signal: AbortSignal.timeout(12000),
  });
  if (!response.ok) return { error: response.status };
  const { name, city, purchases, customerId } = await response.json();
  return { name, city, purchases, customerId };
}
$("bind").onclick = async () => {
  const mobile = mobileOf($("mobile").value);
  if (!session || !/^09\d{9}$/.test(mobile))
    return notify("شمارهٔ کامل همین مشتری را وارد کنید.");
  const origin = "https://omidmed-sales-assistant.vercel.app/*";
  $("bind").disabled = true;
  try {
    if (!(await chrome.permissions.request({ origins: [origin] })))
      return notify("اتصال انجام نشد. پیشنهاد محلی فعال است.");
    const before = await liveState(mobile);
    if (before.session !== session || before.mismatch)
      return notify("چت عوض شده یا شماره با مخاطب نمی‌خواند.");
    const [app] = await chrome.tabs.query({ currentWindow: true, url: origin });
    if (!app)
      return notify(
        "در همین پنجره یک تب امیدمد باز کنید، وارد شوید و برگردید.",
      );
    notify("در حال بررسی خریدهای هلو…");
    const [{ result }] = await chrome.scripting.executeScript({
      target: { tabId: app.id },
      func: fetchSales,
      args: [mobile],
    });
    if (result?.error === 409)
      return notify("شماره مشترک است. اتصال انجام نشد.");
    if (result?.error === 404)
      return notify("پروندهٔ فعال پیدا نشد. پیشنهاد محلی در دسترس است.");
    if (!Array.isArray(result?.purchases)) throw Error();
    if (
      !confirm(
        "مخاطب همین چت " +
          result.name +
          " " +
          (result.city || "") +
          " است؟ فقط در صورت اطمینان تأیید کنید.",
      )
    )
      return notify("اتصال لغو شد.");
    const after = await liveState(mobile);
    if (after.session !== session || after.mismatch)
      return notify("چت تغییر کرده است. اتصال انجام نشد.");
    if (
      !(await send({
        type: "link",
        session,
        customerId: result.customerId,
        purchases: result.purchases,
      }))
    )
      return notify(
        "اتصال انجام نشد. پروندهٔ قبلی یا فضای ذخیره‌سازی را بررسی کنید.",
      );
    $("mobile").value = "";
    notify(
      "خریدها بررسی شد. با استعلام بعدی، فاکتورهای تازه هم بررسی می‌شوند.",
    );
    await watch("status");
  } catch {
    notify(
      "اتصال به هلو انجام نشد. ورود به امیدمد و دسترسی افزونه را بررسی کنید.",
    );
  } finally {
    $("bind").disabled = false;
  }
};
$("unlink").onclick = async () => {
  if (await send({ type: "unlink", session })) {
    offer();
    notify("ارتباط این گفت‌وگو با هلو حذف شد.");
  }
};
init();
