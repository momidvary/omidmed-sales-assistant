importScripts("core.js");
chrome.storage.local.setAccessLevel({accessLevel:"TRUSTED_CONTEXTS"});
function prune(rows) {
  return rows.filter(x=>x.at>Date.now()-90*86400000).slice(0,500);
}
let queue=Promise.resolve();
function change(fn){
  const task=queue.then(async()=>{
    const {rows=[]}=await chrome.storage.local.get("rows");
    const updated=prune(fn(prune(rows)));
    await chrome.storage.local.set({rows:updated});
    return updated;
  });
  queue=task.catch(()=>{});
  return task;
}
chrome.runtime.onInstalled.addListener(()=>chrome.alarms.create("prune",{periodInMinutes:1440}));
chrome.alarms.onAlarm.addListener(()=>change(rows=>rows));
chrome.runtime.onMessage.addListener((msg,sender,respond)=>{
  const panel=sender.url===chrome.runtime.getURL("index.html");
  if(panel && msg.type==="openHoloo"){
    openHoloo(msg.mobile).then(ok=>respond({ok})).catch(()=>respond({ok:false}));
    return true;
  }
  const via=service(sender.url);
  if(!panel && !(via && msg.type==="pair" && sender.frameId===0))return false;
  change(rows=>{
    if(msg.type==="remove")return rows.filter(x=>x.id!==msg.id);
    if(msg.type==="clear")return [];
    if(msg.type==="save" || msg.type==="pair"){
      const question=redact(msg.question??""),reply=redact(msg.reply??"");
      if(!question || !reply)throw Error();
      const old=rows.find(x=>x.id===msg.id);
      const channel=old?.channel||via||msg.channel;
      if(!Object.values(services).includes(channel))throw Error();
      const item={id:old?.id||crypto.randomUUID(),channel,question,reply,at:old?.at||Date.now(),
        approved:panel,result:panel?msg.result:"open"};
      if(!old && rows.some(x=>x.question===question && x.reply===reply && x.channel===channel))return rows;
      return [item,...rows.filter(x=>x.id!==item.id)];
    }
    return rows;
  }).then(rows=>respond(panel?{ok:true,rows}:{ok:true})).catch(()=>respond({ok:false}));
  return true;
});

// The popup can disappear as soon as the tab opens. Hold only the requested
// mobile in worker memory for one hand-off to that specific top-level tab.
const lookupUrl="https://omidmed-sales-assistant.vercel.app/sales/holoo";
const requests=new Map();
async function openHoloo(mobile){
  if(typeof mobile!=="string"||!/^09[0-9]{9}$/.test(mobile))return false;
  const ticket=crypto.randomUUID();
  const url=lookupUrl+"#lookup="+chrome.runtime.id+"."+ticket;
  const tab=await chrome.tabs.create({url,active:true});
  if(!Number.isInteger(tab.id))return false;
  requests.set(ticket,{tab:tab.id,expires:Date.now()+30000,mobile});
  setTimeout(()=>requests.delete(ticket),30000);
  return true;
}
chrome.runtime.onMessageExternal.addListener((msg,sender,reply)=>{
  if(msg?.type!=="consumeHoloo" || sender.frameId!==0 || sender.url?.split("#")[0]!==lookupUrl)return false;
  const pending=requests.get(msg.ticket);
  if(!pending || pending.tab!==sender.tab?.id || pending.expires<=Date.now())return false;
  requests.delete(msg.ticket);
  reply({mobile:pending.mobile});
  return false;
});
