// Runs only on an explicit activeTab gesture. Never read sidebars, inputs,
// cookies or network traffic. Do not retain contact keys outside this tab.
(() => {
  if (globalThis.omidmedWatcher) return;
  let active;
  function scan(){
    const wa = location.hostname==="web.whatsapp.com";
    const root=wa ? document.querySelector("#main, [data-testid=conversation-panel-messages]") : document.querySelector(".chat.active .bubbles, .chat.active .messages-container");
    if(!root || !root.getClientRects().length) return null;
    const items=[];
    let blocked=false;
    const selector=wa ? "[data-id]":".bubble[data-peer-id][data-mid]";
    for(const node of root.querySelectorAll(selector)) {
      if(!node.getClientRects().length || node.closest("aside,footer,header,[contenteditable=true]")) continue;
      let id,peer,out,body;
      if(wa){
        const raw=node.dataset.id;
        if(/^(?:true|false)_.*@(?:g\.us|broadcast|newsletter)_/.test(raw))return null;
        const m=/^(true|false)_(\d+(?::\d+)?@(?:c\.us|s\.whatsapp\.net|lid))_([a-zA-Z0-9_.=-]+)$/.exec(raw);
        if(!m) continue;
        peer=m[2];
        id=raw;
        out=m[1]==="true";
        const opposite=out?".message-in":".message-out";
        if(node.closest(opposite)||node.querySelector(opposite))return null;
        const content=node.querySelector("[data-pre-plain-text]")||node;
        body=content.querySelector("span.selectable-text, [data-testid=msg-text], [data-testid=selectable-text], .copyable-text.selectable-text");
        if(!body&&content.matches(".selectable-text,[data-testid=msg-text]"))body=content;
        if(content.querySelector("blockquote,.reply,.reply-message,[data-testid*=quoted]"))body=null;
        if(!body){blocked=true;continue}
        blocked=false;
      }else{
        peer=node.dataset.peerId;
        if(!/^[1-9]\d*$/.test(peer)) continue;
        id=node.dataset.mid;
        out=node.classList.contains("is-out");
        if(out===node.classList.contains("is-in")) continue;
        body=node.querySelector(".message");
      }
      if(!body || body.closest("[contenteditable=true]") || body.querySelector("blockquote,.reply,.reply-message,[data-testid*=quoted]")) continue;
      items.push({peer,id,out,body});
    }
    const peers=new Set(items.map(x=>x.peer));
    if(peers.size!==1 || (!wa && (!items.some(x=>x.out) || !items.some(x=>!x.out)))) return null;
    return {root,peer:items[0].peer,items,blocked};
  }
  function stop(){
    if(!active)return;
    clearTimeout(active.timer);active.badge.remove();active=null;
  }
  function tick(){
    try{
      const data=scan();
      if(!active || !data || data.blocked || active.root!==data.root || active.peer!==data.peer ||
         active.url!==location.href || Date.now()>active.until || !active.badge.isConnected){stop();return;}
      const pos=data.items.findLastIndex(x=>active.last===x.id);
      if(pos===-1){stop();return;}
      for(const row of data.items.slice(pos+1)){
        active.last=row.id;
        if(active.seen.has(row.id)) continue;
        active.seen.add(row.id);
        const txt=row.body.innerText.trim().slice(0,800);
        if(!txt)continue;
        if(!row.out){
          active.q=(active.q+" "+txt).trim().slice(-800);
        }else if(active.q){
          chrome.runtime.sendMessage({type:"pair",question:active.q,reply:txt}).then(res=>{
            if(!res?.ok)stop();
          }).catch(stop);
          active.q="";
        }
      }
      active.timer=setTimeout(tick,1200);
    }catch{stop();}
  }
  globalThis.omidmedWatcher=(action)=>{
    if(action==="stop")stop();
    if((action==="start"||action==="includeLast") && !active){
      const data=scan();
      if(!data||data.blocked)return {running:false,readable:false};
      const badge=document.createElement("button");
      badge.type="button";badge.textContent="● ثبت کاری امیدمد | توقف";
      badge.style.cssText="position:fixed;top:8px;left:45%;background:#922a16;color:white;z-index:2147483647;font:14px Tahoma;border:2px solid white;padding:7px;border-radius:10px;cursor:pointer";
      badge.onclick=stop;document.body.appendChild(badge);
      active={root:data.root,peer:data.peer,url:location.href,badge,until:Date.now()+8*3600000,
        seen:new Set(data.items.map(x=>x.id)),last:data.items.at(-1).id,q:action==="includeLast"&&!data.items.at(-1).out ? data.items.at(-1).body.innerText.trim().slice(0,800) : ""};
      tick();
    }
    if(active && action==="status"){
      clearTimeout(active.timer);tick();
    }
    return {running:!!active,readable:true,question:active?.q||""};
  };
  window.addEventListener("pagehide",stop);
})();
