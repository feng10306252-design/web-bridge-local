// Opt-in module for pages you own or are explicitly authorized to integrate.
// The page supplies its own chat handler; this module does not inspect arbitrary
// DOM, extract browser credentials, inject automation, or call a provider API.
const sleep=(ms,signal)=>new Promise((resolve,reject)=>{
 if(signal.aborted)return reject(signal.reason||new DOMException("Aborted","AbortError"));
 const t=setTimeout(()=>{signal.removeEventListener("abort",abort);resolve();},ms);
 const abort=()=>{clearTimeout(t);reject(signal.reason||new DOMException("Aborted","AbortError"));};
 signal.addEventListener("abort",abort,{once:true});
});
const abortError=()=>new DOMException("Job inactive","AbortError");
const validCodes=new Set(["adapter_error","rate_limited","unsupported_request","upstream_unavailable"]);
export class PageAdapterError extends Error {
 constructor(code,retryAfter){super("Authorized page reported "+(validCodes.has(code)?code:"adapter_error"));this.code=validCodes.has(code)?code:"adapter_error";this.retryAfter=retryAfter;}
}
function validateBase(base){
 const u=new URL(base);
 if(u.protocol!=="http:"||!["127.0.0.1","localhost","[::1]"].includes(u.hostname)||u.username||u.password||u.pathname!=="/"||u.search||u.hash)
  throw new Error("Use the local bridge origin, without path or credentials");
 return u.origin;
}
export async function connectPageBridge({
 bridgeOrigin,pageKey,adapterId,displayName,models,handle,onStatus=()=>{},pollIntervalMs=250,
}){
 const base=validateBase(bridgeOrigin);
 if(typeof pageKey!=="string"||pageKey.length<24||typeof handle!=="function")throw new Error("Page key and explicit page handler required");
 if(!Number.isInteger(pollIntervalMs)||pollIntervalMs<100||pollIntervalMs>5000)throw new Error("Invalid poll interval");
 let connectionId,stopped=false,active=null;
 const lifecycle=new AbortController();
 function status(state){try{onStatus(state);}catch{/* optional UI callback */}}
 async function post(path,body={},signal=lifecycle.signal){
  const headers={"Content-Type":"application/json",Authorization:"Bearer "+pageKey};
  if(connectionId)headers["X-Web-Bridge-Connection"]=connectionId;
  const response=await fetch(base+path,{method:"POST",headers,body:JSON.stringify(body),cache:"no-store",credentials:"omit",redirect:"error",signal});
  if(!response.ok){const e=new Error("Local bridge returned HTTP "+response.status);e.status=response.status;throw e;}
  return response.json();
 }
 const registered=await post("/page/register",{adapterId,displayName,models});
 if(typeof registered.connectionId!=="string"||!Number.isInteger(registered.heartbeatMs))throw new Error("Invalid bridge registration response");
 connectionId=registered.connectionId;
 const interval=Math.max(100,Math.min(500,Math.floor(registered.heartbeatMs/3),pollIntervalMs));
 status("connected");
 async function runJob(job){
  const ctrl=new AbortController();active=ctrl;
  const abort=()=>ctrl.abort(abortError());lifecycle.signal.addEventListener("abort",abort,{once:true});
  if(lifecycle.signal.aborted)abort();
  let seq=0,chain=Promise.resolve(),accepting=true;
  // Each event is sent exactly once; if delivery fails, never resubmit.
  const send=payload=>{
   if(!accepting||ctrl.signal.aborted)return Promise.reject(abortError());
   const task=chain.then(async()=>{
     if(ctrl.signal.aborted)throw abortError();
     return post("/page/event",{id:job.id,lease:job.lease,seq:++seq,...payload},ctrl.signal);
   });
   chain=task;task.catch(()=>ctrl.abort(abortError()));return task;
  };
  let checking=true;
  const watch=(async()=>{
    try{while(checking&&!ctrl.signal.aborted){await sleep(interval,ctrl.signal);if(!checking)break;const s=await post("/page/state",{id:job.id,lease:job.lease},ctrl.signal);if(!s.active){abort();break;}}}catch{if(checking)abort();}
  })();
  status("working");
  try{
   const result=await handle({
    request:job.request,sessionId:job.sessionId,signal:ctrl.signal,
    emitText:text=>send({type:"text",text}),
    emitToolCall:({id,name,arguments:args})=>send({type:"tool",callId:id,name,arguments:args}),
   });
   await chain;
   if(!ctrl.signal.aborted){
     await send({type:"done",...(result?.finishReason?{finishReason:result.finishReason}:{})});
   }
  }catch(e){
   if(!ctrl.signal.aborted){
     const code=e instanceof PageAdapterError?e.code:"adapter_error";
     try{await send({type:"error",code,...(code==="rate_limited"&&Number.isInteger(e.retryAfter)?{retryAfter:e.retryAfter}:{})});}catch{/* never retry */}
   }
  }finally{
   accepting=false;checking=false;ctrl.abort();await watch;lifecycle.signal.removeEventListener("abort",abort);active=null;
   if(!stopped)status("connected");
  }
 }
 async function stop(){
  if(stopped)return;
  stopped=true;lifecycle.abort();active?.abort(abortError());status("disconnected");
  // A best-effort authenticated disconnect uses a fresh bounded signal.
  try{await post("/page/disconnect",{},AbortSignal.timeout(1500));}catch{/* server heartbeat will expire */}
 }
 const closed=(async()=>{
  try{
   while(!stopped){
    const {job}=await post("/page/poll");
    if(job)await runJob(job);else await sleep(interval,lifecycle.signal);
   }
  }catch{
   if(!stopped){stopped=true;lifecycle.abort();active?.abort();status("disconnected");}
  }
 })();
 return {stop,closed,models:registered.models};
}
