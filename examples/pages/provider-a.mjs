import {connectPageBridge,PageAdapterError} from "/page/adapter.mjs";
const $=id=>document.getElementById(id);
let connection;
const label={connected:"已连接",working:"处理中",disconnected:"未连接"};
function status(s){$("connection").dataset.state=s;$("connection").textContent=label[s];$("connect").disabled=s!=="disconnected";$("disconnect").disabled=s==="disconnected";}
function bubble(role,text){
 const article=document.createElement("article"),title=document.createElement("span"),pre=document.createElement("pre");
 title.className="role";title.textContent=role;pre.textContent=text;article.append(title,pre);$("conversation").append(article);
 while($("conversation").childElementCount>20)$("conversation").firstElementChild.remove();
 return pre;
}
const pause=ms=>new Promise(r=>setTimeout(r,ms));
async function handle({request,sessionId,signal,emitText}){
 const user=[...request.messages].reverse().find(m=>m.role==="user")?.content||"";
 $("session").textContent="会话： "+sessionId;
 bubble("用户",user);
 const out=bubble("网页 A","");
 if(user==="DEMO_RATE_LIMIT"){out.textContent="[模拟上游速率限制：429]";throw new PageAdapterError("rate_limited",30);}
 if(user==="DEMO_PAGE_ERROR"){out.textContent="[模拟页面处理失败]";throw new PageAdapterError("adapter_error");}
 const reply="A 网页实际处理："+user;
 try{for(const text of Array.from(reply).join("").match(/[\s\S]{1,5}/gu)||[reply]){
  if(signal.aborted)throw signal.reason;
  await pause(user==="DEMO_SLOW"?250:60);
  if(signal.aborted)throw signal.reason;
  out.textContent+=text;await emitText(text);
 }}catch(e){if(signal.aborted)out.textContent+=" [已取消]";throw e;}
 return {finishReason:"stop"};
}
$("connect").addEventListener("click",async()=>{
 const key=$("page-key").value;$("page-key").value="";$("connect").disabled=true;
 try{connection=await connectPageBridge({bridgeOrigin:location.origin,pageKey:key,adapterId:"demo-page-a",displayName:"Synthetic Page A",models:[{id:"demo-a-text",stream:true,tools:false,options:[]}],handle,onStatus:status});}catch{$("connection").dataset.state="error";$("connection").textContent="连接失败，请检查授权";$("connect").disabled=false;}
});
$("disconnect").addEventListener("click",async()=>{await connection?.stop();connection=null;});
