// Runs only on an explicit activeTab gesture. Never read sidebars, inputs,
// cookies or network traffic. Do not retain contact keys outside this tab.
(() => {
  if (globalThis.omidmedWatcher) return;
  let active;
  const quote = [
    "blockquote",
    ".reply",
    ".reply-message",
    ".quoted-message",
    "[data-testid*=quoted i]",
    "[data-testid=reply-context]",
    "[aria-label*='quoted message' i]",
    "[aria-label*='پیام نقل']",
    "[aria-label*='پاسخ به پیام']",
    "[aria-label*='replying to' i]",
  ].join(",");
  const skip = "aside,footer,header,[contenteditable=true]";
  const waText =
    ".selectable-text,[data-testid=msg-text],[data-testid=selectable-text]";
  const isPreview = quote + ",[role=button],button,[aria-hidden=true]";
  // Quoted previews can be siblings of the actual message, with their own
  // data-id, direction and data-pre-plain-text. Never read a preview as text.
  function replyBody(node) {
    const candidates = [...node.querySelectorAll(waText)].filter(
      (el) =>
        el.getClientRects().length &&
        !el.closest(skip) &&
        !node.contains(el.closest(isPreview)) &&
        !el.querySelector(isPreview) &&
        !el.querySelector(waText),
    );
    return candidates.length === 1 ? candidates[0] : null;
  }
  let problem;
  function failed(reason) {
    problem = reason;
    return null;
  }
  function scan() {
    const wa = location.hostname === "web.whatsapp.com";
    const root = wa
      ? document.querySelector(
          "#main [data-testid=conversation-panel-messages]",
        ) ||
        document.querySelector(
          "#main, [data-testid=conversation-panel-messages]",
        )
      : document.querySelector(
          ".chat.active .bubbles, .chat.active .messages-container",
        );
    if (!root || !root.getClientRects().length) return failed("panel");
    if (
      (root.closest("#main") || root).querySelector(
        "[data-testid=group-info], .group-chat, .is-group",
      )
    )
      return failed("group");
    const items = [];
    const selector = wa ? "[data-id]" : ".bubble[data-peer-id][data-mid]";
    for (const node of root.querySelectorAll(selector)) {
      if (!node.getClientRects().length || node.closest(skip)) continue;
      let id, peer, out, body;
      if (wa) {
        const raw = node.dataset.id;
        if (node.closest(quote)) continue;
        if (/^(?:true|false)_.*@(?:g\.us|broadcast|newsletter)_/.test(raw))
          return failed("group");
        const m =
          /^(true|false)_(\d+(?::\d+)?@(?:c\.us|s\.whatsapp\.net|lid))_([a-zA-Z0-9_.=-]+)$/.exec(
            raw,
          );
        if (!m) {
          if (/^(?:true|false)_/.test(raw)) return failed("identity");
          continue;
        }
        peer = m[2];
        id = raw;
        out = m[1] === "true";
        const opposite = out ? ".message-in" : ".message-out";
        if (
          node.closest(opposite) ||
          [...node.querySelectorAll(opposite)].some((el) => !el.closest(quote))
        )
          return failed("direction");
        body = replyBody(node);
      } else {
        peer = node.dataset.peerId;
        if (!/^[1-9]\d*$/.test(peer)) return failed("identity");
        id = node.dataset.mid;
        out = node.classList.contains("is-out");
        if (out === node.classList.contains("is-in"))
          return failed("direction");
        body = node.querySelector(".message");
        if (body && (body.closest(skip) || body.querySelector(quote)))
          body = null;
      }
      // An unreadable bubble is a boundary. Never skip backwards over it
      // to import an earlier unanswered question or associate an old reply.
      items.push({ peer, id, out, body });
    }
    if (!items.length) return failed("identity");
    if (new Set(items.map((x) => x.peer)).size !== 1) return failed("mixed");
    if (!wa && (!items.some((x) => x.out) || !items.some((x) => !x.out)))
      return failed("direction");
    return { root, peer: items[0].peer, items };
  }
  function textOf(row) {
    return row.body?.innerText?.trim().slice(0, 800) || "";
  }
  function boundary() {
    active.turn = undefined;
    active.q = "";
    active.skipped = true;
    active.badge.textContent = "● منتظر پیام متنی بعدی | توقف";
  }
  function stop() {
    if (!active) return;
    clearTimeout(active.timer);
    active.badge.remove();
    try {
      chrome.runtime
        .sendMessage({ type: "end", session: active.session })
        .catch(() => {});
    } catch {}
    active = null;
  }
  function capture(out, txt) {
    const state = active;
    if (out && !state.turn) return;
    state.skipped = false;
    if (!out && !state.q) state.turn = crypto.randomUUID();
    state.q = out ? "" : (state.q + " " + txt).trim().slice(-800);
    state.badge.textContent = out
      ? "● ثبت کاری امیدمد | توقف"
      : "● سؤال تازه · افزونه را باز کنید | توقف";
    chrome.runtime
      .sendMessage({
        type: "turn",
        session: state.session,
        turn: state.turn,
        out,
        txt,
      })
      .then((res) => {
        if (!res?.ok && active === state) stop();
      })
      .catch(() => {
        if (active === state) stop();
      });
  }
  function tick() {
    try {
      const data = scan();
      if (
        !active ||
        !data ||
        active.root !== data.root ||
        active.peer !== data.peer ||
        active.url !== location.href ||
        Date.now() > active.until ||
        !active.badge.isConnected
      ) {
        stop();
        return;
      }
      const pos = data.items.findLastIndex((x) => active.last === x.id);
      if (pos === -1) {
        stop();
        return;
      }
      for (const row of data.items.slice(pos + 1)) {
        active.last = row.id;
        if (active.seen.has(row.id)) continue;
        active.seen.add(row.id);
        const txt = textOf(row);
        if (!txt) {
          boundary();
          continue;
        }
        capture(row.out, txt);
      }
      active.timer = setTimeout(tick, 1200);
    } catch {
      stop();
    }
  }
  globalThis.omidmedWatcher = (action, mobile) => {
    if (action === "stop") stop();
    if ((action === "start" || action === "includeLast") && !active) {
      const data = scan();
      if (!data) return { running: false, readable: false, reason: problem };
      const badge = document.createElement("button");
      badge.type = "button";
      badge.textContent = "● ثبت کاری امیدمد | توقف";
      badge.style.cssText =
        "position:fixed;top:8px;left:45%;background:#922a16;color:white;z-index:2147483647;font:14px Tahoma;border:2px solid white;padding:7px;border-radius:10px;cursor:pointer";
      badge.onclick = stop;
      document.body.appendChild(badge);
      active = {
        root: data.root,
        peer: data.peer,
        url: location.href,
        badge,
        until: Date.now() + 8 * 3600000,
        seen: new Set(data.items.map((x) => x.id)),
        last: data.items.at(-1).id,
        q: "",
        session: crypto.randomUUID(),
      };
      if (action === "includeLast") {
        const pending = [];
        for (const row of data.items.slice(-5).reverse()) {
          if (row.out) break;
          const txt = textOf(row);
          if (!txt) break;
          pending.unshift(txt);
        }
        if (!pending.length && !data.items.at(-1).out) boundary();
        for (const txt of pending) capture(false, txt);
      }
      tick();
    }
    if (active && (action === "status" || action === "check")) {
      clearTimeout(active.timer);
      tick();
    }
    const phone = active?.peer.match(
      /^98(9[0-9]{9})(?::[0-9]+)?@(c\.us|s\.whatsapp\.net)$/,
    );
    return {
      running: !!active,
      readable: true,
      skipped: !!active?.skipped,
      session: active?.session,
      turn: active?.turn,
      mismatch: !!(mobile && phone && "0" + phone[1] !== mobile),
      question: active?.q || "",
    };
  };
  window.addEventListener("pagehide", stop);
})();
