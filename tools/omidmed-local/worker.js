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
