import {connectPageBridge,PageAdapterError} from "/page/adapter.mjs";
const $=id=>document.getElementById(id);let connection;
const labels={connected:"已连接",working:"处理中",disconnected:"未连接"};
function status(s){$("connection").dataset.state=s;$("connection").textContent=labels[s];$("connect").disabled=s!=="disconnected";$("disconnect").disabled=s==="disconnected";}
function card(parent,header,body){
 const box=document.createElement("div"),h=document.createElement("div"),pre=document.createElement("pre");
 box.className="task";h.className="role";h.textContent=header;pre.textContent=body;box.append(h,pre);parent.append(box);while(parent.childElementCount>20)parent.firstElementChild.remove();return pre;
}
const pause=ms=>new Promise(r=>setTimeout(r,ms));
async function respond({request,sessionId,signal,emitText,emitToolCall}){
 const recent=request.messages.at(-1),input=recent.content||"";
 card($("jobs"),request.model+" / "+sessionId,input);
 if(input==="DEMO_PAGE_ERROR")throw new PageAdapterError("adapter_error");
 if(request.model==="demo-b-tools"&&recent.role==="user"&&request.tool_choice!=="none"&&request.tools?.some(t=>t.function.name==="local_echo")){
  const args=JSON.stringify({text:input});const callId="call-"+crypto.randomUUID();
  card($("events"),"页面 B 原生工具事件", "local_echo "+args);
  if(signal.aborted)throw signal.reason;
  await emitToolCall({id:callId,name:"local_echo",arguments:args});return {finishReason:"tool_calls"};
 }
 const text=recent.role==="tool"?"B 网页收到工具结果："+input:"B 网页实际处理："+input;
 const result=card($("events"),"页面 B 回复","");
 for(const delta of Array.from(text).join("").match(/[\s\S]{1,4}/gu)||[text]){
   await pause(65);if(signal.aborted){result.textContent+=" [已取消]";throw signal.reason;}result.textContent+=delta;await emitText(delta);
 }
 return {finishReason:"stop"};
}
$("connect").addEventListener("click",async()=>{
 const key=$("page-key").value;$("page-key").value="";$("connect").disabled=true;
 try{connection=await connectPageBridge({bridgeOrigin:location.origin,pageKey:key,adapterId:"demo-page-b",displayName:"Synthetic Page B",models:[{id:"demo-b-text",stream:true,tools:false,options:[]},{id:"demo-b-tools",stream:true,tools:true,options:[]}],handle:respond,onStatus:status});}catch{$("connection").dataset.state="error";$("connection").textContent="连接失败，请检查授权";$("connect").disabled=false;}
});
$("disconnect").addEventListener("click",async()=>{await connection?.stop();connection=null;});
