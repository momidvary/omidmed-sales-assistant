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
  let problem, diagnostic;
  function failed(reason) {
    problem = reason;
    return null;
  }

  const directionSelector =
    ".message-in,.message-out,[data-testid=msg-in],[data-testid=msg-out]";
  const groupAddress =
    /@(?:g\.us|broadcast|newsletter|group|community)(?:_|$)/i;
  // Only parse direction and JID. The rest of the message key is opaque,
  // and can include a participant suffix, "+", "/" or ":".
  const keyPattern =
    /^(true|false)_(\d+(?::\d+)?@(?:c\.us|s\.whatsapp\.net|lid))_(\S+)$/;
  function visible(node) {
    // Some builds put data-id on a wrapper with display:contents.
    return (
      node &&
      !node.closest("[hidden],[aria-hidden=true]") &&
      (node.getClientRects().length ||
        node.querySelector(directionSelector + "," + waText)?.getClientRects()
          .length)
    );
  }
  function contactAnchor(main) {
    const header = main.querySelector("header");
    if (!visible(header)) return null;
    const label = header.querySelector(
      "[data-testid=conversation-info-header-chat-title], [data-testid=conversation-title], span[title], span[dir=auto]",
    );
    if (!visible(label)) return null;
    const title = (label.title || label.innerText || "").trim();
    if (!title) return null;
    // A name alone cannot establish that this is a one-to-one conversation.
    const cues = [...header.querySelectorAll("span,div,[aria-label]")].filter(
      (el) => el !== label && !el.contains(label) && visible(el),
    );
    const direct = cues.some((el) =>
      [el.title, el.getAttribute("aria-label"), el.innerText].some((t) =>
        /^(?:click here for contact info|contact info|برای (?:دیدن|مشاهدهٔ?) اطلاعات مخاطب (?:اینجا )?(?:کلیک|ضربه) (?:کنید|بزنید)|اطلاعات مخاطب)$/i.test(
          t?.trim() || "",
        ),
      ),
    );
    return { header, label, title, direct };
  }
  function scanWhatsApp(root) {
    const main = root.closest("#main") || root;
    const header = main.querySelector("header");
    if (
      header &&
      /click here for group info|group info|اطلاعات گروه|مشخصات گروه/i.test(
        header.innerText,
      )
    )
      return failed("group");
    const isRow = (node) =>
      visible(node) && !node.closest(skip) && !node.closest(quote);
    const marked = [
      ...root.querySelectorAll("[data-id],[data-message-id],[data-msg-id]"),
    ].filter(isRow);
    const directions = [...root.querySelectorAll(directionSelector)]
      .filter(isRow)
      .filter((el) => !el.parentElement?.closest(directionSelector));
    const parsed = [];
    let unfamiliar = false;
    for (const node of marked) {
      const raw =
        node.dataset.id || node.dataset.messageId || node.dataset.msgId || "";
      if (groupAddress.test(raw)) return failed("group");
      const match = keyPattern.exec(raw);
      if (!match) {
        if (/^(?:true|false)_/.test(raw)) unfamiliar = true;
        continue;
      }
      const [, flag, peer] = match;
      const out = flag === "true";
      const opposite = out
        ? ".message-in,[data-testid=msg-in]"
        : ".message-out,[data-testid=msg-out]";
      if (
        node.closest(opposite) ||
        [...node.querySelectorAll(opposite)].some((el) => !el.closest(quote))
      )
        return failed("direction");
      parsed.push({ peer, id: raw, out, node });
    }
    const peers = new Set(parsed.map((row) => row.peer));
    if (peers.size > 1) return failed("mixed");
    const anchor = contactAnchor(main);
    // Only structural flags go to the popup. No names, DOM, text, or IDs.
    diagnostic = [
      "W2",
      marked.length ? "I" : "-",
      parsed.length ? "K" : "-",
      directions.length ? "D" : "-",
      anchor?.direct ? "C" : anchor ? "H" : "-",
      unfamiliar ? "U" : "-",
    ].join("");
    const uncovered = directions.some(
      (el) => !parsed.some((r) => r.node.contains(el) || el.contains(r.node)),
    );
    if (parsed.length && !unfamiliar && !uncovered) {
      return {
        root,
        peer: parsed[0].peer,
        items: parsed.map(({ id, peer, out, node }) => ({
          id,
          peer,
          out,
          body: replyBody(node),
        })),
      };
    }
    // When row IDs are unavailable, pin the same visible contact and exact
    // message elements for this session. Never infer identity from text alone.
    // "typing…" can temporarily replace the private contact hint.
    // Keep an existing session only with the same header and last bubble.
    const pinned =
      active?.anchor &&
      sameAnchor(active.anchor, anchor) &&
      directions.includes(active.last);
    if ((!anchor?.direct && !pinned) || !directions.length)
      return failed("identity");
    const items = [];
    for (const el of directions) {
      const out = el.matches(".message-out,[data-testid=msg-out]");
      if (out === el.matches(".message-in,[data-testid=msg-in]"))
        return failed("direction");
      const rowKey = el.closest("[data-id]")?.dataset.id || "";
      if (/^(?:true|false)_/.test(rowKey) && out !== rowKey.startsWith("true_"))
        return failed("direction");
      items.push({ id: el, out, body: replyBody(el) });
    }
    return { root, peer: parsed[0]?.peer || "", anchor, items };
  }
  function sameAnchor(before, after) {
    if (!before || !after) return before === after;
    return (
      before.header === after.header &&
      before.label === after.label &&
      before.title === after.title
    );
  }
  function scan() {
    diagnostic = "";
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
    if (wa) return scanWhatsApp(root);
    const items = [];
    for (const node of root.querySelectorAll(
      ".bubble[data-peer-id][data-mid]",
    )) {
      if (!node.getClientRects().length || node.closest(skip)) continue;
      const peer = node.dataset.peerId;
      if (!/^[1-9]\d*$/.test(peer)) return failed("identity");
      const id = node.dataset.mid;
      const out = node.classList.contains("is-out");
      if (out === node.classList.contains("is-in")) return failed("direction");
      let body = node.querySelector(".message");
      if (body && (body.closest(skip) || body.querySelector(quote)))
        body = null;
      items.push({ peer, id, out, body });
    }
    if (!items.length) return failed("identity");
    if (new Set(items.map((x) => x.peer)).size !== 1) return failed("mixed");
    if (!items.some((x) => x.out) || !items.some((x) => !x.out))
      return failed("direction");
    return { root, peer: items[0].peer, items };
  }
  // Suppress sensitive messages in the isolated tab, before any runtime
  // message, popup preview or local sample. Never look back past one.
  function textOf(row) {
    const text = row.body?.innerText?.trim() || "";
    if (text && salesAdvisor.sensitive(text)) {
      active.sensitive = true;
      return "";
    }
    return text.slice(0, 800);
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
    state.sensitive = false;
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
        !sameAnchor(active.anchor, data.anchor) ||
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
      if (!data)
        return { running: false, readable: false, reason: problem, diagnostic };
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
        anchor: data.anchor,
        url: location.href,
        badge,
        until: Date.now() + 8 * 3600000,
        seen: data.anchor
          ? new WeakSet(data.items.map((x) => x.id))
          : new Set(data.items.map((x) => x.id)),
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
      sensitive: !!active?.sensitive,
      session: active?.session,
      turn: active?.turn,
      mismatch: !!(mobile && phone && "0" + phone[1] !== mobile),
      question: active?.q || "",
    };
  };
  window.addEventListener("pagehide", stop);
})();
