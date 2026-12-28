const $=id=>document.getElementById(id);
let tab,via,editing,rows=[],running=false,limit=15;
const notify=text=>$("notice").textContent=text;
const fa=n=>n.toLocaleString("fa-IR");
const field=(key,t)=>$(key).value=t;
for(const name of Object.values(services))$("via").add(new Option(name,name));
function edit(x){
  editing=x?.id;
  field("via",x?.channel||via||"واتساپ");
  $("via").disabled=!!x;
  field("question",x?.question||"");
  field("reply",x?.reply||"");
  field("result",x?.result||"open");
  $("heading").textContent=x?"بازبینی نمونه":"نمونهٔ کاری تازه";
  $("matches").replaceChildren();
  notify("");window.scrollTo(0,0);
}
function display(){
  $("samples").replaceChildren();
  $("count").textContent=fa(rows.filter(x=>!x.approved).length)+" در انتظار · "+fa(rows.length)+" کل";
  const list=rows.filter(x=>(x.question+" "+x.reply+" "+x.channel).includes($("search").value.trim()));
  $("more").hidden=list.length<=limit;
  for(const x of list.slice(0,limit)){
    const article=document.createElement("article");
    const btn=document.createElement("button"),del=document.createElement("button");
    article.textContent=x.channel+" · "+new Date(x.at).toLocaleDateString("fa-IR")+" · "+(x.approved?"تأییدشده":"در انتظار بازبینی")+"\n"+x.question.slice(0,110)+"\n";
    btn.textContent="بازبینی";btn.className="light";btn.onclick=()=>edit(x);
    del.textContent="حذف";del.className="danger";
    del.onclick=async()=>{if(confirm("این نمونه حذف شود؟")){await send({type:"remove",id:x.id});if(x.id===editing)edit();}};
    article.append(btn," ",del);$("samples").append(article);
  }
}
async function send(msg){
  try{
    const res=await chrome.runtime.sendMessage(msg);
    if(!res?.ok)throw Error();
    rows=res.rows;display();return true;
  }catch{notify("تغییر ثبت نشد. فضای ذخیره‌سازی مرورگر را بررسی کنید.");return false;}
}
$("suggest").onclick=()=>{
  const results=similar(redact($("question").value),rows).filter(x=>x.id!==editing);
  const el=$("matches");el.textContent=results.length?"نمونه‌های قبلی · قیمت و موجودی را دوباره بررسی کنید.":"هنوز نمونهٔ مشابه تأییدشده‌ای نداریم.";
  for(const x of results){
    const a=document.createElement("article");
    a.textContent=(x.result==="won"?"با اعلام فروشنده به فاکتور رسید":"نمونهٔ قبلی")+"\n"+x.question+"\n"+x.reply;el.append(a);
  }
};
$("reset").onclick=()=>edit();
$("search").oninput=()=>{limit=15;display();};
$("more").onclick=()=>{limit+=15;display();};
$("save").onclick=async()=>{
  const question=redact($("question").value),reply=redact($("reply").value);
  if(!question||!reply)return notify("سؤال و پاسخ هر دو لازم‌اند.");
  if(await send({type:"save",question,reply,id:editing,result:$("result").value,channel:$("via").value})){
    edit();notify("ذخیره شد. از این نمونه برای پیشنهادهای محلی استفاده می‌شود.");
  }
};
$("export").onclick=()=>{
  const ok=rows.filter(x=>x.approved);
  if(!ok.length)return notify("هنوز نمونه‌ای تأیید نشده است.");
  if(!confirm("خروجی شامل متن نمونه‌هاست. فایل را در محل خصوصی نگه دارید."))return;
  const a=document.createElement("a");
  a.href=URL.createObjectURL(new Blob([JSON.stringify(ok,null,2)],{type:"application/json"}));
  a.download="omidmed-examples.json";a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000);
};
$("clear").onclick=async()=>{
  if(confirm("همهٔ نمونه‌های ذخیره‌شده پاک شوند؟ این کار قابل بازگشت نیست.")){
    if(running)await watch("stop");
    await send({type:"clear"});edit();
  }
};
async function watch(action){
  try{
    await chrome.scripting.executeScript({target:{tabId:tab.id},files:["watch.js"]});
    const [row]=await chrome.scripting.executeScript({target:{tabId:tab.id},func:a=>globalThis.omidmedWatcher(a),args:[action]});
    running=row.result.running;
    $("currentRow").hidden=running;
    if(running && row.result.question && !editing && !$("question").value){
      field("question",redact(row.result.question));$("suggest").click();
    }
    if(!running)$("current").checked=false;
    $("status").textContent=running?"ثبت نمونهٔ کاری روشن است":"ثبت خودکار خاموش است";
    $("watch").textContent=running?"توقف ثبت":"شروع ثبت همین گفت‌وگو";
    $("watch").className=running?"danger":"";
    notify(row.result.readable?"":"ثبت شروع نشد. آخرین پیام متنی چت خصوصی را روی صفحه بیاورید و دوباره امتحان کنید. برای روش دستی متن پیام را انتخاب و افزونه را دوباره باز کنید.");
  }catch{notify("امکان دسترسی به این صفحه نیست. ثبت دستی در دسترس است.");}
}
$("watch").onclick=async()=>{
  if(!running&&!confirm("این چت فقط کاری است و طرفین از ثبت نمونه برای آموزش فروش مطلع‌اند؟"))return;
  await watch(running?"stop":$("current").checked?"includeLast":"start");
};
async function init(){
  [tab]=await chrome.tabs.query({active:true,currentWindow:true});
  via=service(tab?.url);
  $("site").textContent=via||"ثبت دستی";
  edit();await send({type:"list"});
  if(!via){$("holoo").open=true;return;}
  $("live").hidden=false;
  await watch("status");
  try{
    const [s]=await chrome.scripting.executeScript({target:{tabId:tab.id},func:()=>String(getSelection()).slice(0,800)});
    if(s.result && !$("question").value && !editing)field("question",redact(s.result));
  }catch{notify("متن را در فرم وارد کنید.");}
}
init();
