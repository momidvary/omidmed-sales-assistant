// Runs only on an explicit activeTab gesture. Never read sidebars, inputs,
// cookies or network traffic. Do not retain contact keys outside this tab.
(() => {
  if (globalThis.omidmedWatcher) return;
  let active;
  function scan(){
    const wa = location.hostname==="web.whatsapp.com";
    const root=wa ? document.querySelector("#main") : document.querySelector(".chat.active .bubbles, .chat.active .messages-container");
    if(!root || !root.getClientRects().length) return null;
    const items=[];
    const selector=wa ? "[data-id]":".bubble[data-peer-id][data-mid]";
    for(const node of root.querySelectorAll(selector)) {
      if(!node.getClientRects().length) continue;
      let id,peer,out,body;
      if(wa){
        const m=/^(true|false)_(\d+(?:@c\.us|@lid))_([a-zA-Z0-9]+)$/.exec(node.dataset.id);
        if(!m) continue;
        [, ,peer,id]=m;
        out=m[1]==="true";
        if(!node.closest(out?".message-out":".message-in") && !node.querySelector(out?".message-out":".message-in"))continue;
        body=node.querySelector("[data-pre-plain-text] span.selectable-text");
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
    if(peers.size!==1 || !items.some(x=>x.out) || !items.some(x=>!x.out)) return null;
    return {root,peer:items[0].peer,items};
  }
  function stop(){
    if(!active)return;
    clearTimeout(active.timer);active.badge.remove();active=null;
  }
  function tick(){
    try{
      const data=scan();
      if(!active || !data || active.root!==data.root || active.peer!==data.peer ||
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
    if(action==="start" && !active){
      const data=scan();
      if(!data)return {running:false,readable:false};
      const badge=document.createElement("button");
      badge.type="button";badge.textContent="● ثبت کاری امیدمد | توقف";
      badge.style.cssText="position:fixed;top:8px;left:45%;background:#922a16;color:white;z-index:2147483647;font:14px Tahoma;border:2px solid white;padding:7px;border-radius:10px;cursor:pointer";
      badge.onclick=stop;document.body.appendChild(badge);
      active={root:data.root,peer:data.peer,url:location.href,badge,until:Date.now()+8*3600000,
        seen:new Set(data.items.map(x=>x.id)),last:data.items.at(-1).id,q:""};
      tick();
    }
    return {running:!!active,readable:true};
  };
  window.addEventListener("pagehide",stop);
})();
