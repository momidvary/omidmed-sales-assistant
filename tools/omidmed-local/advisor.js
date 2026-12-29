// Local learning uses sales tactics, never verbatim answers, as draft material.
(() => {
  const clean = (s) =>
    String(s ?? "")
      .replace(/ي/g, "ی")
      .replace(/ك/g, "ک")
      .replace(/\u200c/g, " ");
  const categories = [
    ["الکترود چسبی", /چسبی|چسبي/],
    ["الکترود", /الکترود/],
    ["ملحفه", /ملحفه|ملافه/],
    ["نیدل", /نیدل|سوزن/],
    ["پروب", /پروب/],
    ["پک", /پک/],
    ["پد", /پد|فرانسوی|اسپانیایی/],
    ["کیف", /کیف/],
    ["استرپ", /استرپ/],
    ["ژل", /ژل/],
  ];
  function product(text) {
    const s = clean(text);
    return categories.find(([, pattern]) => pattern.test(s))?.[0] || "";
  }
  function sensitive(text) {
    if (
      /سپرده (?:مبدا|مبدأ|مقصد)|صاحب سپرده|بانک مقصد|شناسه (?:واریز|پرداخت)|مبلغ انتقال|شبای|شماره پیگیری|شماره مرجع|رسید (?:بانکی|انتقال)|IR(?:[ -]*[۰-۹٠-٩0-9]){16}|(?:[۰-۹٠-٩0-9][ -]*){16}/i.test(
        clean(text).replace(/[\u200e\u200f]/g, ""),
      )
    )
      return true;
    return /آدرس|کد پستی|کدپستی|شماره کارت|شماره حساب|شماره شبا|واریز|رسید پرداخت|رمز|کد تأیید|کد تایید|کد ملی|بیمار(?!ستان)|تشخیص بیماری|نسخه پزشک|واژینال|رکتال|مقعدی|[0-9۰-۹٠-٩]{12}/.test(
      clean(text),
    );
  }
  function intent(text) {
    const s = clean(text);
    if (
      sensitive(s) ||
      /لغو|پیام ند|مزاحم|مرجوع|شکایت|خراب|پس می|حساسیت|درمان درد/.test(s)
    )
      return "review";
    if (/رهگیری|کد پست|ارسال شد|سفارشم|کی می رسه|کی میرسه/.test(s))
      return "track";
    if (/کیفیت|دوام|اعتماد|مطمئن|ضمانت|جنسش|پارگی|چسبندگی|دوخت/.test(s))
      return "trust";
    if (/کرایه|ارسال رایگان|هزینه (پست|حمل|ارسال)|باربری|پست می/.test(s))
      return "ship";
    if (/قبلی|دفعه قبل|مثل قبل|همیشگی|همون|همان|مجدداً/.test(s))
      return "repeat";
    if (/قیمت|قیمتش|چند(ه|ی| می)|تومن|تومان|تخفیف|نرخ/.test(s)) return "price";
    if (/موجود|دارین|دارید/.test(s)) return "stock";
    if (/سفارش|بفرست|ارسال|می خوام|میخوام|می خواهم|میخواهم|لازم دار/.test(s))
      return "order";
    return "other";
  }
  function summary(purchases) {
    return purchases.slice(0, 3).map((sale) => {
      const at = Date.parse(sale.createdAt);
      const valid =
        Number.isFinite(at) &&
        new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Tehran" }).format(
          at,
        ) === sale.date;
      return {
        at: valid ? at : null,
        products: [
          ...new Set(
            sale.products
              .slice(0, 6)
              .filter((p) => !sensitive(p.name))
              .map((p) => product(p.name))
              .filter(Boolean),
          ),
        ],
      };
    });
  }
  // Only the latest eligible turn gets credit for an observed invoice.
  // Three recent invoices are not a complete negative label.
  function reconcile(rows, key, purchases, now = Date.now()) {
    if (!key) return rows;
    const eligible = rows.filter(
      (x) =>
        !x.private &&
        x.key === key &&
        x.answered &&
        x.reply &&
        x.result !== "lost",
    );
    const result = rows.map((x) => ({ ...x }));
    for (const sale of purchases) {
      if (!sale.at || sale.at > now) continue;
      for (const row of result)
        if (row.key === key && row.evidence === sale.at) delete row.evidence;
      const best = eligible
        .filter(
          (x) =>
            sale.at > x.answered &&
            sale.at - x.answered <= 7 * 86400000 &&
            sale.products.includes(product(x.question)),
        )
        .sort((a, b) => b.answered - a.answered)[0];
      if (best) result.find((x) => x.id === best.id).evidence = sale.at;
    }
    return result;
  }
  function draft(question, rows, context = [], prior = "") {
    const s = clean(question).trim();
    if (!s) return null;
    const kind = intent(s),
      item =
        product(s) ||
        (/کیفیت|قیمت|گرون|چند|جنسش|همون|همان|دارید|دارین|دوام/.test(s)
          ? product(prior)
          : "");
    if (kind === "review" || s.includes("[خصوصی]"))
      return {
        text: "",
        reason: "این مورد را شخصاً بررسی کنید. پیشنهاد فروش آماده نشد.",
      };
    if (
      /(?:اجازه بدی[ند]|اجازه بدهید|صبر کنید|فرصت بدی[ند]).{0,30}(?:پیدا کنم|بپرسم|چک کنم|بررسی کنم)/.test(
        s,
      )
    )
      return {
        text: "حتماً، ممنونم. هر وقت فرصت کردید بفرستید.",
        reason: "مخاطب کمی زمان خواسته است. فعلاً منتظر پاسخ بمان.",
      };
    if (kind === "track")
      return {
        text: "برای پیگیری، شمارهٔ سفارش را می‌فرمایید تا وضعیت ارسال را بررسی کنم؟",
        reason: "وضعیت ارسال را از دفتر فاکتور بررسی کن.",
      };
    if (kind === "ship")
      return {
        text: "برای خرید بیشتر از ۲۰ میلیون تومان، ارسال با امیدمد است. شهر مقصد و مقدار سفارش را می‌فرمایید تا هزینهٔ حمل را بررسی کنم؟",
        reason: "ملاک، جمع همین سفارش بدون کرایه است.",
      };
    if (kind === "trust") {
      const feature = {
        پد: "جنس روکش، دوخت لبه یا دوام پد",
        ملحفه: "ضخامت، ابعاد یا بسته‌بندی ملحفه",
        "الکترود چسبی": "چسبندگی یا سایز الکترود",
      }[item];
      return {
        text: feature
          ? "برای اینکه دقیق راهنمایی‌تون کنم، " + feature + " براتون مهم‌تره؟"
          : "از نظر کیفیت چه ویژگی‌ای براتون مهم‌تره؟ اگر تجربهٔ نامطلوبی داشتید بفرمایید تا همون مورد رو بررسی کنیم.",
        reason: "پیش از معرفی خریدار دیگر، اجازهٔ او را در پرونده بررسی کن.",
      };
    }
    const previous = context.find((x) =>
      item ? x.products.includes(item) : x.products.length,
    )?.products;
    if (
      kind === "repeat" ||
      (previous &&
        item &&
        ["price", "stock", "order"].includes(kind) &&
        !/چینی|فرانسوی|اسپانیایی|سایز|[۰-۹0-9]/.test(s))
    ) {
      const match =
        item && previous ? item : previous?.length === 1 ? previous[0] : "";
      if (match)
        return {
          text:
            "برای " +
            match +
            "، همون مدل خرید قبلی مدنظرتونه یا مدل دیگه‌ای؟ مقدار موردنیاز رو هم بفرمایید تا قیمت و موجودی امروز رو چک کنم.",
          reason:
            "این گروه کالا در خریدهای هلو دیده شد. مدل و مقدار را تأیید بگیر.",
        };
      if (kind === "repeat")
        return {
          text: "لطفاً نام کالا و مقدار موردنیاز رو تأیید کنید تا سفارش قبلی رو با درخواست جدید تطبیق بدم.",
          reason: "کالای قبلی را نمی‌شود با اطمینان انتخاب کرد.",
        };
    }
    if (!item && kind === "other" && !/سلام|درود/.test(s))
      return { text: "", reason: "موضوع روشن نیست. پاسخ را خودت بررسی کن." };
    if (!item)
      return {
        text: "سلام، خوش اومدید. چه کالایی و حدوداً چه تعدادی برای مرکزتون نیاز دارید؟",
        reason: "ابتدا نوع کالا را مشخص کن.",
      };
    const detail =
      {
        پد: "جنس و ابعاد پد",
        پروب: "نوع پروب و مدل دستگاه",
        ملحفه: "گرماژ و رنگ ملحفه",
        نیدل: "سایز نیدل",
        پک: "ترکیب هر پک",
        "الکترود چسبی": "سایز الکترود",
      }[item] || "مدل " + item;
    const hasCount =
      /[0-9۰-۹٠-٩]+\s*(عدد|کارتن|جفت|تا|بسته|پک|جعبه)|(?:یک|دو|سه|چهار|پنج)\s*(عدد|جفت|کارتن|بسته|پک|جعبه)/.test(
        s,
      );
    if (item === "پروب" && /اشکی/.test(s))
      return {
        text: "برای پروب اشکی لطفاً مدل دستگاه یا عکس سوکت رو بفرستید تا سازگاری و موجودی رو قبل از ثبت سفارش بررسی کنم.",
        reason: "سازگاری با دستگاه را پیش از ثبت سفارش تأیید کن.",
      };
    const hasSpec =
      /فرانسوی|چینی|اسپانیایی|اشکی|[۰-۹0-9]+\s*(?:گرم|[x*×]|سانت)/.test(s);
    const options = {
      count: {
        pattern: /تعداد|چند |مقدار|چقدر/,
        text:
          "چه تعدادی از " +
          item +
          " نیاز دارید تا قیمت و موجودی امروز رو براتون بررسی کنم؟",
      },
      spec: {
        pattern: /مدل|جنس|سایز|ابعاد|گرماژ|نوع|ترکیب/,
        text:
          detail +
          " موردنظرتون رو می‌فرمایید تا قیمت و موجودی همون مورد رو بررسی کنم؟",
      },
      destination: {
        pattern: /شهر|مقصد/,
        text:
          "برای " +
          item +
          " قیمت و موجودی امروز رو بررسی می‌کنم. برای محاسبهٔ کرایه، شهر مقصد رو هم می‌فرمایید؟",
      },
    };
    const pool = rows.filter(
      (x) =>
        x.reply &&
        x.result !== "lost" &&
        product(x.question) === item &&
        intent(x.question) === kind &&
        !sensitive(x.reply) &&
        !sensitive(x.question),
    );
    const choices =
      hasCount && hasSpec
        ? ["destination"]
        : hasCount
          ? ["spec"]
          : hasSpec
            ? ["count"]
            : ["spec", "count"];
    const ranked = choices
      .map((key) => {
        const option = options[key];
        const samples = pool.filter((x) => option.pattern.test(clean(x.reply)));
        const sales = samples.filter((x) => x.evidence).length;
        const score = samples.reduce(
          (n, x) =>
            n +
            (x.evidence
              ? 6
              : x.approved && x.result === "won"
                ? 4
                : x.approved
                  ? 2
                  : 1),
          0,
        );
        return { text: option.text, score, sales, n: samples.length };
      })
      .sort((a, b) => b.score - a.score);
    const best = ranked[0];
    const fa = (n) => n.toLocaleString("fa-IR");
    return {
      text: best.text,
      reason: best.n
        ? "بر پایهٔ " +
          fa(best.n) +
          " پاسخ مشابه شما · " +
          fa(best.sales) +
          " مورد با فاکتور بعدی هم‌گروه در هلو"
        : "پیشنهاد اولیه برای " +
          item +
          " · قیمت و موجودی را جداگانه بررسی کن.",
    };
  }
  globalThis.salesAdvisor = { product, summary, reconcile, draft, sensitive };
})();
