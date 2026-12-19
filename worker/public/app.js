import { detectPlatform, extractVerificationCode } from "/message-utils.js";
const $ = (id) => document.getElementById(id);
let allMessages = [];
const cookie = (name) => document.cookie.split("; ").find(x => x.startsWith(name + "="))?.split("=").slice(1).join("=") || "";
const csrf = () => decodeURIComponent(cookie("inbox_csrf"));
async function api(path, options={}) {
  const headers = new Headers(options.headers || {});
  if (options.method && options.method !== "GET") headers.set("X-CSRF-Token", csrf());
  const response = await fetch(path, {...options, headers, credentials:"same-origin"});
  if (response.status === 401) showLogin();
  if (!response.ok) throw new Error((await response.text()).slice(0,180));
  return response.status === 204 ? null : response.json();
}
function showLogin(){ $("login-panel").classList.remove("hidden"); $("inbox-panel").classList.add("hidden"); $("refresh").classList.add("hidden"); }
function showInbox(){ $("login-panel").classList.add("hidden"); $("inbox-panel").classList.remove("hidden"); $("refresh").classList.remove("hidden"); }
function render(){
  const q=$("search").value.trim().toLowerCase();
  const rows=allMessages.filter(m=>[m.to,m.from,m.body,detectPlatform(m)].join(" ").toLowerCase().includes(q));
  $("messages").replaceChildren();
  if(!rows.length){const e=document.createElement("div");e.className="empty";e.textContent=allMessages.length?"没有匹配短信":"暂无短信";$("messages").append(e);return;}
  for(const m of rows){
    const card=document.createElement("article");card.className="message";
    const top=document.createElement("div");top.className="message-top";
    const sender=document.createElement("span");sender.textContent="来自 "+String(m.from ?? "");
    const time=document.createElement("time");time.textContent=new Date(m.received_at).toLocaleString();
    top.append(sender,time);
    const dest=document.createElement("div");dest.className="muted";dest.textContent="收件号码 "+String(m.to ?? "");
    const platform=document.createElement("div");platform.className="platform-tag";platform.textContent="平台识别："+detectPlatform(m);
    const body=document.createElement("p");body.className="message-body";body.textContent=String(m.body ?? "");
    const actions=document.createElement("div");actions.className="message-actions";
    const code=extractVerificationCode(m.body);
    if(code){
      const otp=document.createElement("span");otp.className="otp";otp.textContent=code;
      const copy=document.createElement("button");copy.textContent="复制验证码";
      copy.addEventListener("click",async()=>{
        try{await navigator.clipboard.writeText(code);copy.textContent="已复制";}
        catch{copy.textContent="复制失败";copy.title="请检查浏览器剪贴板权限";}
      });
      actions.append(otp,copy);
    }
    card.append(top,dest,platform,body,actions);$("messages").append(card);
  }
}
function renderDiagnostics(data){
  const root=$("diagnostics");root.replaceChildren();
  if(!data.numbers.length){const empty=document.createElement("div");empty.className="empty";empty.textContent="尚未登记号码";root.append(empty);}
  for(const n of data.numbers){
    const card=document.createElement("article");card.className="diagnostic-card";
    const title=document.createElement("strong");title.textContent=(n.label||"号码")+" · "+n.phone_number;
    const state=document.createElement("div");state.className="diagnostic-state";state.textContent=n.sms_capability==="observed"?"已观察到入站短信":"入站能力未知（尚无收件证据）";
    const count=document.createElement("div");count.className="muted";count.textContent="累计收到 "+String(n.received_messages)+" 条";
    const last=document.createElement("div");last.className="muted";last.textContent="最近收件："+(n.last_successful_sms_at?new Date(n.last_successful_sms_at+"Z").toLocaleString():"暂无记录");
    const unknown=document.createElement("div");unknown.className="diagnostic-note";unknown.textContent="运营商状态、号码类型、平台资格：未知（未独立验证）";
    card.append(title,state,count,last,unknown);root.append(card);
  }
  const hook=document.createElement("p");hook.className="muted";hook.textContent=data.webhook_configured?"短信回调：已配置（不代表号码投递成功）":"短信回调：未配置";root.append(hook);
  const checked=document.createElement("p");checked.className="muted";checked.textContent="检测时间："+new Date(data.checked_at).toLocaleString();root.append(checked);
}
async function load(){
  $("status").textContent="正在加载…";
  try{
    const [messages,numbers,diagnosticsResult]=await Promise.all([
      api("/api/messages?limit=200"),
      api("/api/numbers"),
      api("/api/diagnostics").then(data=>({ok:true,data})).catch(error=>({ok:false,error}))
    ]);
    allMessages=messages;
    $("numbers").replaceChildren();
    for(const n of numbers){const el=document.createElement("div");el.className="number";el.textContent=(n.label||"号码")+" · "+n.phone_number;$("numbers").append(el);}
    if(diagnosticsResult.ok) renderDiagnostics(diagnosticsResult.data);
    else {const root=$("diagnostics");root.replaceChildren();const e=document.createElement("div");e.className="empty";e.textContent="号码检测暂不可用，短信收件箱仍可正常查看。";root.append(e);}
    $("status").textContent=allMessages.length+" 条短信";render();
  }catch(e){$("status").textContent="加载失败："+e.message;}
}
$("login-form").addEventListener("submit",async e=>{
  e.preventDefault();$("login-error").textContent="";
  const data=new URLSearchParams({password:$("password").value});
  try{await api("/api/login",{method:"POST",headers:{"Content-Type":"application/x-www-form-urlencoded"},body:data});$("password").value="";showInbox();await load();}
  catch(err){$("login-error").textContent="登录失败，请检查密码或稍后重试。";}
});
$("refresh").addEventListener("click",load);
$("logout").addEventListener("click",async()=>{try{await api("/api/logout",{method:"POST"});}finally{showLogin();}});
$("search").addEventListener("input",render);
api("/api/session").then(()=>{showInbox();load();}).catch(showLogin);
