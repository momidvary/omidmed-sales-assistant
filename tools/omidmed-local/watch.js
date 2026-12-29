// Runs only on an explicit activeTab gesture. Never read sidebars, inputs,
// cookies or network traffic. Do not retain contact keys outside this tab.
(() => {
  if (globalThis.omidmedWatcher) return;
  let active, calibration;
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
  function replyBody(node, selector = waText) {
    const candidates = [node, ...node.querySelectorAll(selector)].filter(
      (el) =>
        el.matches(selector) &&
        visible(el) &&
        !el.closest(skip) &&
        !el.closest(isPreview) &&
        !el.querySelector(isPreview) &&
        !el.querySelector(selector),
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
  // Opaque WhatsApp IDs carry no reliable direction. Only use the physical
  // position of a bubble after the seller identifies their own side. Text
  // alignment (especially RTL vs LTR), colours and absence of ticks are not cues.
  const rowSelector = "[role=row],[data-testid=msg-container]";
  const idSelector = "[data-id],[data-message-id],[data-msg-id]";
  const plain = "[data-pre-plain-text]";
  function bubbleSide(root, row, body, panel) {
    let box;
    // Use the outer bubble, not an inline span or a short line inside it.
    for (
      let el = body?.parentElement || row;
      el && el !== root && root.contains(el);
      el = el.parentElement
    ) {
      const rect = el.getBoundingClientRect();
      if (
        rect.width &&
        rect.height &&
        rect.width < panel.width * 0.94 &&
        getComputedStyle(el).display !== "inline"
      )
        box = rect;
      if (el === row && row.matches(rowSelector)) break;
      if (
        el.parentElement === root ||
        (el.parentElement?.childElementCount > 1 &&
          [...el.parentElement.children].some(
            (child) =>
              child !== el &&
              (child.matches(plain + "," + waText) ||
                child.querySelector(plain + "," + waText)),
          ))
      )
        break;
    }
    if (!box || !panel.width) return;
    const left = box.left - panel.left,
      right = panel.right - box.right;
    const near = Math.min(left, right);
    if (
      near < -2 ||
      near > panel.width * 0.25 ||
      Math.abs(left - right) < panel.width * 0.08
    )
      return;
    return left < right ? "left" : "right";
  }
  function calibratedRows(root, anchor, side, isRow) {
    if (!anchor?.direct && !(active?.side && sameAnchor(active.anchor, anchor)))
      return failed("identity");
    const rows = new Set();
    const markers = root.querySelectorAll(
      [rowSelector, idSelector, plain, waText].join(","),
    );
    for (const el of markers) {
      if (!isRow(el) || el.closest(isPreview)) continue;
      // Use one stable element for a row, including media-only boundaries.
      const row =
        el.closest("[role=row]") || el.closest("[data-testid=msg-container]");
      if (row && root.contains(row)) {
        rows.add(row);
        continue;
      }
      if (el.querySelector(rowSelector)) continue;
      if (el.matches(idSelector) && el.querySelector(plain + "," + idSelector))
        continue;
      const parent = el.closest(plain) || el.closest(idSelector);
      rows.add(
        parent && root.contains(parent) && parent !== root ? parent : el,
      );
    }
    const panel = root.getBoundingClientRect();
    const items = [];
    let readable = false,
      positioned = false;
    for (const row of rows) {
      const text =
        row.matches(waText) ||
        [...row.querySelectorAll(waText)].some((el) => !el.closest(isPreview));
      // Timestamps and media labels may also have dir attributes. Restrict
      // generic spans to the message content when metadata is present.
      const content =
        row.matches(plain) || row.querySelector(plain)
          ? plain + " span:is([dir=auto],[dir=rtl],[dir=ltr])"
          : "span[dir=auto]";
      const body = replyBody(row, text ? waText : content);
      const edge = body && bubbleSide(root, row, body, panel);
      readable ||= !!body;
      positioned ||= !!edge;
      const out = edge ? edge === side : undefined;
      if (
        edge &&
        side &&
        !out &&
        [
          ...row.querySelectorAll(
            '[data-icon="msg-check"],[data-icon="msg-dblcheck"],[data-testid="msg-dblcheck"]',
          ),
        ].some((el) => visible(el) && !el.closest(quote))
      )
        return failed("conflict");
      items.push({ id: row, out, body: edge ? body : null });
    }
    diagnostic +=
      (rows.size ? "R" : "-") +
      (readable ? "T" : "-") +
      (positioned ? "P" : "-");
    if (!positioned && !active) return failed(readable ? "layout" : "text");
    if (!side) {
      clearTimeout(calibration?.timer);
      calibration = {
        root,
        anchor,
        last: items.at(-1).id,
        url: location.href,
        timer: setTimeout(() => {
          calibration = undefined;
        }, 60000),
      };
      return failed("side");
    }
    if (
      !active &&
      (!calibration ||
        calibration.root !== root ||
        !sameAnchor(calibration.anchor, anchor) ||
        calibration.url !== location.href ||
        !rows.has(calibration.last))
    )
      return failed("changed");
    return { root, peer: "", anchor, items, side };
  }
  function scanWhatsApp(root, side) {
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
    const marked = [...root.querySelectorAll(idSelector)].filter(isRow);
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
      "W3",
      marked.length ? "I" : "-",
      parsed.length ? "K" : "-",
      directions.length ? "D" : "-",
      anchor?.direct ? "C" : anchor ? "H" : "-",
      unfamiliar ? "U" : "-",
    ].join("");
    if (!parsed.length && !directions.length && !unfamiliar)
      return calibratedRows(root, anchor, side, isRow);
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
  function scan(side = active?.side) {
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
    if (wa) return scanWhatsApp(root, side);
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
    active.observer?.disconnect();
    document.removeEventListener("pointerdown", flush, true);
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
      ? "● در حال ذخیرهٔ پاسخ | توقف"
      : "● سؤال تازه · افزونه را باز کنید | توقف";
    const sentTurn = state.turn;
    chrome.runtime
      .sendMessage({
        type: "turn",
        session: state.session,
        turn: state.turn,
        out,
        txt,
      })
      .then((res) => {
        if (active !== state) return;
        if (!res?.ok) return stop();
        if (out && state.turn === sentTurn && !state.q)
          state.badge.textContent = res.saved
            ? "● پاسخ ثبت شد | توقف"
            : "● پاسخ ذخیره نشد | توقف";
      })
      .catch(() => {
        if (active === state) stop();
      });
  }
  // Check only the pinned conversation. A seller can leave it long before
  // the periodic scan. Flush on DOM insertion and before navigation clicks.
  function flush(event) {
    if (!active || event?.target === active.badge) return;
    clearTimeout(active.timer);
    tick();
  }
  function observeWhatsApp(state) {
    state.observer = new MutationObserver((changes) => {
      if (active !== state) return;
      if (
        changes.some((change) => {
          const node =
            change.target.nodeType === Node.ELEMENT_NODE
              ? change.target
              : change.target.parentElement;
          return (
            node &&
            !node.closest(skip) &&
            (change.type === "characterData" || change.addedNodes.length)
          );
        })
      )
        flush();
    });
    state.observer.observe(state.root, {
      subtree: true,
      childList: true,
      characterData: true,
    });
    document.addEventListener("pointerdown", flush, true);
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
        if (active.seen.has(row.id)) {
          active.last = row.id;
          continue;
        }
        // WhatsApp sometimes appends an empty shell before the message text.
        // Leave the cursor behind it briefly, never skip across an unknown row.
        if (
          active.observer &&
          row === data.items.at(-1) &&
          !row.body?.innerText?.trim()
        ) {
          if (active.pending?.id !== row.id)
            active.pending = { id: row.id, until: Date.now() + 3000 };
          if (Date.now() < active.pending.until) break;
        }
        active.pending = undefined;
        active.last = row.id;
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
  // Explicit, read-only recovery for one selected sample. A new capture
  // session cannot establish a previous contact's identity. Require a unique
  // exact question and a seller review, never link or save automatically.
  function recover(request) {
    if (
      !active ||
      active.session !== request?.session ||
      location.hostname !== "web.whatsapp.com"
    )
      return { error: "inactive" };
    flush();
    if (!active) return { error: "inactive" };
    const data = scan();
    if (
      !data ||
      data.root !== active.root ||
      data.peer !== active.peer ||
      !sameAnchor(data.anchor, active.anchor) ||
      !data.items.some((row) => row.id === active.last)
    )
      return { error: "inactive" };
    const rows = data.items.slice(-30);
    const normalize = (s) =>
      s
        .replace(/[۰-۹٠-٩]/g, (d) =>
          String(d.charCodeAt(0) - (d.charCodeAt(0) > 1750 ? 1776 : 1632)),
        )
        .replace(/\s+/g, " ")
        .trim();
    const question = normalize(request.question);
    if (
      !question ||
      question.length >= 800 ||
      /\[(شماره|خصوصی|نشانی)\]/.test(question) ||
      salesAdvisor.sensitive(question)
    )
      return { error: "ambiguous" };
    const matches = [];
    for (let i = 0; i < rows.length; i++) {
      let text = "";
      for (let j = i; j < rows.length; j++) {
        const row = rows[j];
        if (row.out !== false || !row.body) break;
        const part = normalize(row.body.innerText);
        if (!part || salesAdvisor.sensitive(part)) break;
        text = text ? text + " " + part : part;
        if (!question.startsWith(text)) break;
        if (text === question) {
          matches.push(j);
          break;
        }
      }
    }
    if (matches.length !== 1) return { error: "ambiguous" };
    const parts = [];
    for (const row of rows.slice(matches[0] + 1)) {
      if (row.out === false && row.body) break;
      const text = row.body?.innerText.trim();
      if (row.out !== true || !text || salesAdvisor.sensitive(text))
        return { error: "unsafe" };
      parts.push(text);
    }
    const reply = parts.join("\n");
    if (!reply || reply.length > 800 || salesAdvisor.sensitive(reply))
      return { error: "unsafe" };
    return { reply };
  }
  globalThis.omidmedWatcher = (action, mobile, side, request) => {
    if (action === "recover") return recover(request);
    if (action === "stop") stop();
    if ((action === "start" || action === "includeLast") && !active) {
      if (side && side !== "right" && side !== "left")
        return { running: false, readable: false, reason: "direction" };
      const data = scan(side);
      if (side && data && !data.side)
        return { running: false, readable: false, reason: "changed" };
      if (!data)
        return { running: false, readable: false, reason: problem, diagnostic };
      clearTimeout(calibration?.timer);
      calibration = undefined;
      const badge = document.createElement("button");
      badge.type = "button";
      badge.textContent = "● ثبت کاری امیدمد | توقف";
      badge.style.cssText =
        "position:fixed;top:8px;left:45%;background:#922a16;color:white;z-index:2147483647;font:14px Tahoma;border:2px solid white;padding:7px;border-radius:10px;cursor:pointer";
      badge.onclick = stop;
      document.body.appendChild(badge);
      active = {
        root: data.root,
        side: data.side,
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
      if (location.hostname === "web.whatsapp.com") observeWhatsApp(active);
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
      question: active?.pending ? "" : active?.q || "",
    };
  };
  window.addEventListener("pagehide", stop);
})();
