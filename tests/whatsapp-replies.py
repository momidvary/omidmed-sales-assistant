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
    page.add_script_tag(path=str(watch.with_name("advisor.js")))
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
    # WhatsApp variations: opaque message key, secondary participant, ID on a
    # display:contents wrapper, and ID-free bubbles with a private contact header.
    page.evaluate("""() => {
      reset();
      list.innerHTML='<div style="display:contents" data-id="false_123@lid_a:b+/=_456@lid"><div class="message-in">'+body("new")+'</div></div>';
    }""")
    assert page.evaluate('omidmedWatcher("includeLast").question') == "new"
    page.evaluate("""() => {
      reset();
      window.plain=(text,out=false)=>{
        const row=document.createElement("div");
        row.className=out?"message-out":"message-in";
        row.innerHTML=body(text);list.append(row);
      };
      plain("should not be read");
    }""")
    missing = page.evaluate('omidmedWatcher("includeLast")')
    assert missing["reason"] == "identity" and missing["diagnostic"].startswith("W3")
    assert not page.evaluate('turns')
    page.evaluate("""() => {
      reset();
      document.querySelector("#main").insertAdjacentHTML("afterbegin",'<header><span title="Customer">Customer</span><span>click here for contact info</span></header>');
      plain("older");
      plain("بانک مقصد نمونه، صاحب سپرده نمونه");
    }""")
    state=page.evaluate('omidmedWatcher("includeLast")')
    assert state["running"] and state["sensitive"] and not state["question"]
    assert "Customer" not in str(state) and not page.evaluate('turns')
    page.evaluate('document.querySelector("header span:last-child").textContent="typing…"')
    page.evaluate('plain("پد دارید؟");plain("چند جفت؟",true);omidmedWatcher("status")')
    assert page.evaluate("turns")==[[False,"پد دارید؟"],[True,"چند جفت؟"]]
    page.evaluate('plain("رسید انتقال آزمایشی");omidmedWatcher("status")')
    assert len(page.evaluate("turns"))==2
    page.evaluate('document.querySelector("header span").title="Someone else";plain("different chat")')
    assert not page.evaluate('omidmedWatcher("status").running')
    assert len(page.evaluate("turns"))==2
    page.evaluate('reset();plain("group");document.querySelector("header span:last-child").textContent="click here for group info"')
    assert page.evaluate('omidmedWatcher("includeLast").reason')=="group"
    assert not page.evaluate('turns')
    page.evaluate('reset();document.querySelector("header").remove();add(body("new"));list.firstChild.dataset.id="false_123@lid_extra/part+_456@lid"')
    assert page.evaluate('omidmedWatcher("includeLast").question')=="new"
    # W2I--C-: direct header, opaque IDs and no incoming/outgoing classes.
    page.evaluate("""() => {
      reset();
      document.querySelector("#main").insertAdjacentHTML("afterbegin",'<header><span title="Customer">Customer</span><span>click here for contact info</span></header>');
      window.hint = document.querySelector("header span:last-child");
      window.bubble=(edge,text,extra="",role=true)=>{
        const row=document.createElement("div");
        row.dataset.id="opaque"+Math.random();
        if(role)row.setAttribute("role","row");
        row.style.cssText="display:flex;justify-content:"+edge+";padding:0 6%";
        row.innerHTML='<div style="width:35%">'+extra+'<div data-pre-plain-text="test"><span dir="rtl">'+text+'</span></div></div>';
        list.append(row);
      };
      bubble("right","older");
      bubble("left","پد دارید؟",'<blockquote>'+body("quote")+'</blockquote>');
    }""")
    choose = page.evaluate('omidmedWatcher("includeLast")')
    assert choose["reason"] == "side" and choose["diagnostic"] == "W3I--C-RTP", choose
    assert "Customer" not in str(choose) and not page.evaluate('turns')
    state = page.evaluate('omidmedWatcher("includeLast",null,"right")')
    assert state["running"] and state["question"] == "پد دارید؟", state
    page.evaluate("""() => {
      hint.textContent="typing…";
      bubble("right","چند جفت؟",'<span data-icon="msg-dblcheck">✓</span>');
      bubble("center","system");
      bubble("right","unrelated");
      bubble("left","بانک مقصد نمونه");
      bubble("right","private response");
      omidmedWatcher("status");
    }""")
    assert page.evaluate("turns") == [[False, "پد دارید؟"], [True, "چند جفت؟"]]
    page.evaluate('document.querySelector("header span").title="Someone else";bubble("left","wrong contact")')
    assert not page.evaluate('omidmedWatcher("status").running')
    assert len(page.evaluate("turns")) == 2
    page.evaluate('reset();hint.textContent="click here for contact info";bubble("right","older","",false)')
    assert page.evaluate('omidmedWatcher("start").reason') == "side"
    assert page.evaluate('omidmedWatcher("start",null,"left").running')
    assert not page.evaluate("turns")
    page.evaluate('bubble("right","new","",false);bubble("left","reply","",false);omidmedWatcher("status")')
    assert page.evaluate("turns") == [[False,"new"],[True,"reply"]]
    page.evaluate('reset();bubble("left","private")')
    assert page.evaluate('omidmedWatcher("start").reason') == "side"
    page.evaluate('document.querySelector("header span").title="Different"')
    assert page.evaluate('omidmedWatcher("includeLast",null,"right").reason') == "changed"
    page.evaluate('hint.textContent="click here for group info"')
    assert page.evaluate('omidmedWatcher("start").reason') == "group"
    page.evaluate('hint.textContent="online"')
    assert page.evaluate('omidmedWatcher("start").reason') == "identity"
    page.evaluate('reset();hint.textContent="contact info";bubble("center","ambiguous")')
    assert page.evaluate('omidmedWatcher("start").reason') == "layout"
    page.evaluate('reset();bubble("right","sent",\'<span data-icon="msg-check">✓</span>\')')
    assert page.evaluate('omidmedWatcher("start").reason') == "side"
    assert page.evaluate('omidmedWatcher("includeLast",null,"left").reason') == "conflict"
    assert not page.evaluate("turns")
    page.evaluate("""() => {
      reset(); bubble("left","question");
      list.firstChild.insertAdjacentHTML("beforeend",'<span dir="ltr">13:58</span>');
    }""")
    assert page.evaluate('omidmedWatcher("includeLast").reason') == "side"
    assert page.evaluate('omidmedWatcher("includeLast",null,"right").question') == "question"
    # A reply appears, then the next browser event switches to another chat.
    page.evaluate("""() => {
      reset();hint.textContent="contact info";bubble("left","چند وقته آماده میشه؟");
      omidmedWatcher("includeLast");omidmedWatcher("includeLast",null,"right");
    }""")
    page.evaluate("""async () => {
      bubble("right","فردا آماده میشه");
      await new Promise(resolve=>setTimeout(resolve,30));
      document.querySelector("header span").title="Other";
      list.replaceChildren();bubble("left","different contact");
      omidmedWatcher("status");
    }""")
    assert not page.evaluate('omidmedWatcher("status").running')
    assert page.evaluate("turns") == [[False,"چند وقته آماده میشه؟"],[True,"فردا آماده میشه"]], page.evaluate("turns")
    # Recovery is only a preview on an explicitly active, unchanged chat.
    page.evaluate("""() => {
      window.replay=()=>{
        omidmedWatcher("start");
        const state=omidmedWatcher("start",null,"right");
        return omidmedWatcher("recover",null,null,{session:state.session,question:"آماده میشه؟"});
      };
      reset();bubble("left","آماده میشه؟");bubble("right","فردا");bubble("right","بعدازظهر");
    }""")
    assert page.evaluate('replay().reply') == "فردا\nبعدازظهر"
    assert not page.evaluate('turns')
    page.evaluate('reset();bubble("left","آماده میشه؟");bubble("right","اول");bubble("left","آماده میشه؟");bubble("right","دوم")')
    assert page.evaluate('replay().error') == "ambiguous"
    page.evaluate('reset();bubble("left","آماده میشه؟");bubble("right","شماره حساب نمونه")')
    assert page.evaluate('replay().error') == "unsafe"
    assert page.evaluate('omidmedWatcher("recover",null,null,{session:"expired"}).error') == "inactive"
    assert not page.evaluate("turns")
    # Rendering in two phases shouldn't lose or duplicate a reply.
    page.evaluate("""async () => {
      reset();bubble("left","سؤال");omidmedWatcher("includeLast");omidmedWatcher("includeLast",null,"right");
      bubble("right","");await new Promise(r=>setTimeout(r,10));
      list.lastChild.querySelector("span").textContent="پاسخ";
      document.body.dispatchEvent(new Event("pointerdown"));
      omidmedWatcher("status");
    }""")
    assert page.evaluate("turns") == [[False,"سؤال"],[True,"پاسخ"]]
    # Render the actual popup with a mocked activeTab to exercise both clicks.
    page.evaluate("""html => {
      reset(); bubble("left","پد دارید؟");
      document.body.insertAdjacentHTML("beforeend",html);
      window.chrome.tabs={query:async()=>[{id:1,url:location.href}]};
      window.chrome.scripting={executeScript:async ({func,args})=>
        [{result:func ? func(...args) : undefined}]};
      const collect = chrome.runtime.sendMessage;
      chrome.runtime.sendMessage = async m=>({...await collect(m),rows:[]});
    }""", watch.with_name("index.html").read_text().split("<script")[0])
    page.on("dialog", lambda dialog: dialog.accept())
    for name in ("core.js", "panel.js"):
        page.add_script_tag(path=str(watch.with_name(name)))
    page.locator("#live").wait_for()
    page.locator("#current").check()
    page.locator("#watch").click()
    page.locator("#right").wait_for()
    assert page.locator("#current").is_checked() and not page.evaluate("turns")
    page.locator("#right").click()
    page.locator("#advice").wait_for()
    assert page.locator("#question").input_value() == "پد دارید؟"
    assert page.locator("#sides").is_hidden()
    assert page.evaluate("turns") == [[False, "پد دارید؟"]]
    page.locator("#watch").click()
    assert not page.evaluate('omidmedWatcher("status").running')
    # Run the real worker against an in-memory Chrome store. The seller must
    # approve the recovered text; no new sample or fake response time.
    page.evaluate("""() => {
      window.importScripts=()=>{};
      const storage=()=>{
        let data={};
        return {setAccessLevel:()=>{}, get:async()=>structuredClone(data),
          set:async v=>{Object.assign(data,structuredClone(v))},
          remove:async key=>{delete data[key]}};
      };
      chrome.storage={local:storage(),session:storage()};
      chrome.alarms={onAlarm:{addListener:()=>{}}};
      chrome.runtime={
        getURL:()=> "chrome-extension://example/index.html",
        onInstalled:{addListener:()=>{}},
        onMessageExternal:{addListener:()=>{}},
        onMessage:{addListener:fn=>window.receive=fn},
        sendMessage:m=>new Promise(resolve=>receive(m,{
          url:["turn","end"].includes(m.type)?location.href:chrome.runtime.getURL(),frameId:0
        },resolve))
      };
    }""")
    page.add_script_tag(path=str(watch.with_name("worker.js")))
    page.evaluate("""async () => {
      reset();bubble("left","آماده میشه؟");bubble("right","فردا");
      await chrome.storage.local.set({rows:[{id:crypto.randomUUID(),at:Date.now(),
        question:"آماده میشه؟",reply:"",channel:"واتساپ",result:"open",approved:false}]});
      await watch("start");await watch("start","right");
    }""")
    page.get_by_text("یافتن پاسخ در همین چت",exact=True).click()
    page.wait_for_function('document.getElementById("reply").value==="فردا"')
    assert not page.evaluate('chrome.storage.local.get("rows").then(x=>x.rows[0].reply)')
    page.locator("#save").click()
    result=page.evaluate('chrome.storage.local.get("rows").then(x=>x.rows)')
    assert len(result)==1 and result[0]["approved"] and result[0]["reply"]=="فردا"
    assert "answered" not in result[0]
    page.evaluate("""async () => {
      bubble("left","سؤال تازه");
      await new Promise(r=>setTimeout(r,10));
      bubble("right","پاسخ تازه");
    }""")
    page.wait_for_function('document.body.innerText.includes("● پاسخ ثبت شد")')
    page.evaluate('document.querySelector("header span").title="Next";list.replaceChildren();bubble("left","unrelated")')
    page.wait_for_function('!omidmedWatcher("status").running')
    result=page.evaluate('chrome.storage.local.get("rows").then(x=>x.rows)')
    assert len(result)==2 and result[0]["reply"]=="پاسخ تازه" and result[0]["question"]=="سؤال تازه"
    browser.close()
    print("WhatsApp reply, ambiguous text, change of peer and group checks passed")
