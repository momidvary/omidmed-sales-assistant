"""Offline DOM smoke test. Run with Playwright and system Chromium."""
from pathlib import Path
from playwright.sync_api import sync_playwright

watch = Path(__file__).resolve().parents[1] / "tools/omidmed-local/watch.js"
with sync_playwright() as p:
    browser = p.chromium.launch(executable_path="/usr/bin/chromium", headless=True)
    page = browser.new_page()
    page.route("**/*", lambda r: r.fulfill(
        content_type="text/html; charset=utf-8",
        body='<div id="main"><div data-testid="conversation-panel-messages" id="list"></div></div>'))
    page.goto("https://web.whatsapp.com/")
    page.add_script_tag(path=str(watch))
    page.evaluate("""() => {
      window.turns=[];
      window.chrome={runtime:{sendMessage:async m=>{
        if(m.type==="turn")turns.push([m.out,m.txt]);return {ok:true};
      }}};
      let seq=0;
      window.reset=()=>{omidmedWatcher("stop");list.replaceChildren();turns.length=0;};
      window.add=(content,out=false,peer="123@lid")=>{
        const row=document.createElement("div");
        row.dataset.id=out+"_"+peer+"_"+(++seq);
        row.className=out?"message-out":"message-in";
        row.innerHTML='<div data-pre-plain-text="test">'+content+'</div>';
        list.append(row);
      };
      window.body=txt=>'<span class="selectable-text">'+txt+'</span>';
    }""")
    for marker in ('data-testid="quoted-message"', 'class="reply-message"',
                   'role="button"', 'aria-label="Quoted message"'):
        page.evaluate("""marker=>{
          reset();add(body("earlier"),true);
          add('<div '+marker+'>'+body("quoted text")+'</div>'+body("new reply"));
        }""", marker)
        assert page.evaluate('omidmedWatcher("includeLast").question') == "new reply"
        assert page.evaluate("turns") == [[False, "new reply"]]
    page.evaluate("""() => {
      reset();add(body("stale"));
      add('<blockquote><div class="message-out" data-id="true_44@c.us_quote">'+body("old")+'</div></blockquote>');
    }""")
    state = page.evaluate('omidmedWatcher("includeLast")')
    assert state["running"] and state["skipped"] and not page.evaluate("turns")
    page.evaluate("""() => {
      add('<div data-testid="quoted-message">'+body("old")+'</div>'+body("next"));
      add('<div role="button">'+body("old")+'</div>'+body("answer"),true);
      omidmedWatcher("status");
    }""")
    assert page.evaluate("turns") == [[False, "next"], [True, "answer"]]
    page.evaluate('add(body("unrelated"),false,"777@lid")')
    assert not page.evaluate('omidmedWatcher("status").running')
    assert len(page.evaluate("turns")) == 2
    page.evaluate('reset();add(body("first")+body("second"))')
    assert page.evaluate('omidmedWatcher("includeLast").skipped')
    assert not page.evaluate("turns")
    for peer in ("11@g.us", "44@broadcast", "33@newsletter"):
        page.evaluate('peer=>{reset();add(body("ignore"),false,peer)}', peer)
        assert page.evaluate('omidmedWatcher("includeLast").reason') == "group"
        assert not page.evaluate("turns")
    browser.close()
    print("WhatsApp reply, ambiguous text, change of peer and group checks passed")
