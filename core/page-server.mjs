import http from "node:http";
import {readFile} from "node:fs/promises";
import {randomUUID} from "node:crypto";
import {PageBroker,PageError,validateRequest} from "./page-broker.mjs";
import {allowedPageOrigin,loopbackHost,checkKey} from "./page-config.mjs";

const security={"Cache-Control":"no-store","X-Content-Type-Options":"nosniff","Referrer-Policy":"no-referrer","X-Frame-Options":"DENY"};
const csp="default-src 'none'; script-src 'self'; connect-src 'self'; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'";
const json=(res,status,data,headers={})=>{
 if(res.destroyed||res.writableEnded)return;
 res.writeHead(status,{...security,"Content-Type":"application/json; charset=utf-8",...headers});res.end(JSON.stringify(data));
};
const err=(code,status,message)=>new PageError(code,status,message);
const errBody=e=>({error:{code:e.code||"bridge_error",message:e instanceof PageError?e.message:"Page bridge request failed",type:"web_bridge_error"}});
const fail=(res,e,headers={})=>json(res,e instanceof PageError?e.status:500,errBody(e),{...headers,...(e.retryAfter!==undefined?{"Retry-After":String(e.retryAfter)}:{})});
function readJson(req,limit,signal){
 const len=Number(req.headers["content-length"]);
 if(Number.isFinite(len)&&len>limit){req.resume();return Promise.reject(err("body_limit",413,"Request body exceeds limit"));}
 if(!/^application\/json(?:\s*;|$)/i.test(req.headers["content-type"]||"")){req.resume();return Promise.reject(err("bad_type",415,"Content-Type must be application/json"));}
 return new Promise((resolve,reject)=>{
   let total=0,done=false;const chunks=[];
   const finish=(error,value)=>{
    if(done)return;done=true;req.off("data",data);req.off("end",end);req.off("error",errorFn);req.off("aborted",abort);
    signal?.removeEventListener("abort",abort);if(error){req.resume();reject(error);}else resolve(value);
   };
   const data=b=>{total+=b.length;if(total>limit)return finish(err("body_limit",413,"Request body exceeds limit"));chunks.push(b);};
   const end=()=>{try{const obj=JSON.parse(Buffer.concat(chunks).toString("utf8"));if(!obj||Array.isArray(obj)||typeof obj!=="object")throw Error();finish(null,obj);}catch{finish(err("bad_json",400,"Invalid JSON object"));}};
   const errorFn=()=>finish(err("bad_body",400,"Request could not be read"));
   const abort=()=>finish(err("cancelled",499,"Request cancelled"));
   if(signal?.aborted)return abort();
   req.on("data",data);req.once("end",end);req.once("error",errorFn);req.once("aborted",abort);signal?.addEventListener("abort",abort,{once:true});
 });
}
const pageRoutes=new Set(["/page/register","/page/poll","/page/state","/page/event","/page/disconnect"]);
const allowedSession=/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const assets={
 "/page/adapter.mjs":{url:new URL("../webpage/adapter.mjs",import.meta.url),type:"text/javascript; charset=utf-8"},
 "/demo/a":{url:new URL("../examples/pages/provider-a.html",import.meta.url),type:"text/html; charset=utf-8",demo:true},
 "/demo/b":{url:new URL("../examples/pages/provider-b.html",import.meta.url),type:"text/html; charset=utf-8",demo:true},
 "/demo/a.mjs":{url:new URL("../examples/pages/provider-a.mjs",import.meta.url),type:"text/javascript; charset=utf-8",demo:true},
 "/demo/b.mjs":{url:new URL("../examples/pages/provider-b.mjs",import.meta.url),type:"text/javascript; charset=utf-8",demo:true},
 "/demo/demo.css":{url:new URL("../examples/pages/demo.css",import.meta.url),type:"text/css; charset=utf-8",demo:true},
};
function statusHtml(s,demo){
 const cells=[["已连接页面",s.connectedAdapters],["已注册模型",s.availableModels],["等待任务",s.pendingJobs],["执行中",s.runningJobs],["完成",s.completedJobs],["失败",s.failedJobs],["拒绝",s.rejectedJobs],["取消",s.cancelledJobs]];
 return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta http-equiv="refresh" content="3"><title>Web Bridge Local · 网页适配</title><style>body{background:#0b1020;color:#e8edf6;font:16px system-ui;margin:0}main{max-width:1000px;margin:auto;padding:44px 20px}h1{font-size:38px;margin:10px 0}p{color:#acbbd1;line-height:1.7}.tag{color:#7deab7;font:14px system-ui}.grid{display:grid;grid-template-columns:repeat(4,1fr);gap:12px;margin:28px 0}.cell{padding:18px;border:1px solid #304160;background:#131c32;border-radius:12px}.cell span{color:#aab9d0;display:block}.cell strong{font-size:32px}code,a{color:#9edaff}.box{border:1px solid #304160;padding:20px;border-radius:12px}@media(max-width:680px){.grid{grid-template-columns:repeat(2,1fr)}}</style></head><body><main><span class="tag">Web Bridge Local · 2.1 RC · WEBPAGE MODE</span><h1>授权网页对话桥</h1><p>页面主动连接 → 注册模型 → 本地 API 请求 → 网页处理 → 实时回传。仅限用户自有或明确允许自动化集成的页面。</p><div class="grid">${cells.map(([k,v])=>`<div class="cell"><span>${k}</span><strong>${v}</strong></div>`).join("")}</div><div class="box"><p>OpenAI-compatible：<code>GET /v1/models</code>、<code>POST /v1/chat/completions</code><br>页面发现：<code>GET /v1/page-adapters</code>（客户端鉴权）</p>${demo?'<p>离线合成演示：<a href="/demo/a">页面 A</a> · <a href="/demo/b">页面 B</a>。等待本人输入独立页面密钥并连接。</p>':""}<p>不读取 Cookie 或网页登录态；不公布会话、页面地址或密钥。未接入的网页不会被假装成模型。</p></div></main></body></html>`;
}
function streamResponse(res,model){
 const common={id:"chatcmpl-"+randomUUID(),object:"chat.completion.chunk",created:Math.floor(Date.now()/1000),model};
 let started=false;
 const chunk=(delta,finish_reason=null)=>res.write("data: "+JSON.stringify({...common,choices:[{index:0,delta,finish_reason}]})+"\n\n");
 function start(){
   if(started)return;started=true;res.writeHead(200,{...security,"Content-Type":"text/event-stream; charset=utf-8","X-Accel-Buffering":"no","Connection":"keep-alive"});res.flushHeaders();chunk({role:"assistant"});
 }
 return {
   onEvent(event){if(res.destroyed)return;start();if(event.type==="text")chunk({content:event.text});else if(event.type==="tool")chunk({tool_calls:[{index:event.index,...event.tool}]});},
   finish(reason){if(res.destroyed)return;start();chunk({},reason);res.end("data: [DONE]\n\n");},
   error(e){if(res.destroyed)return;if(!started)return fail(res,e);res.end("data: "+JSON.stringify(errBody(e))+"\n\n");}
 };
}
function resultResponse(res,model,result){
 const message={role:"assistant",content:result.content||null};
 if(result.tools.length)message.tool_calls=result.tools;
 if(!result.tools.length&&message.content===null)message.content="";
 json(res,200,{id:"chatcmpl-"+randomUUID(),object:"chat.completion",created:Math.floor(Date.now()/1000),model,choices:[{index:0,message,finish_reason:result.finishReason}]});
}
export function createPageBridge(config){
 const broker=new PageBroker(config);
 const state=()=>({ok:true,status:"running",version:"2.1.0-rc.1",transport:"authorized_webpage",localOnly:true,authRequired:true,...broker.snapshot()});
 const server=http.createServer(async(req,res)=>{
   const address=server.address();
   if(!address||!loopbackHost(req.headers.host,address.port))return fail(res,err("untrusted_host",403,"Host is not allowed"));
   let path;try{const u=new URL(req.url,"http://127.0.0.1");if(u.origin!=="http://127.0.0.1"||u.search||u.hash||!req.url.startsWith("/"))throw Error();path=u.pathname;}catch{return fail(res,err("invalid_url",400,"Invalid request URL"));}
   const origin=req.headers.origin;
   const isPage=pageRoutes.has(path)||path==="/page/adapter.mjs";
   const pageOriginAllowed=allowedPageOrigin(origin,address.port,config.origins);
   const cors=isPage&&pageOriginAllowed?{"Access-Control-Allow-Origin":origin,Vary:"Origin"}:{};
   if(isPage){
      if(origin!==undefined&&!pageOriginAllowed)return fail(res,err("untrusted_origin",403,"Page origin is not configured"));
      if(req.method==="OPTIONS"){
        if(!pageOriginAllowed)return fail(res,err("untrusted_origin",403,"Page origin is not configured"));
        if(!["POST","GET"].includes(req.headers["access-control-request-method"]))return fail(res,err("bad_preflight",405,"Unsupported method"),cors);
        res.writeHead(204,{...security,...cors,"Access-Control-Allow-Methods":"GET, POST, OPTIONS","Access-Control-Allow-Headers":"Authorization, Content-Type, X-Web-Bridge-Connection","Access-Control-Max-Age":"120",...(req.headers["access-control-request-private-network"]==="true"?{"Access-Control-Allow-Private-Network":"true"}:{})});return res.end();
      }
   }else if(origin!==undefined&&origin!=="http://"+req.headers.host){return fail(res,err("untrusted_origin",403,"API origin is not allowed"));}
   if(req.method==="GET"&&path==="/health")return json(res,200,state());
   if(req.method==="GET"&&path==="/"){res.writeHead(200,{...security,"Content-Type":"text/html; charset=utf-8","Content-Security-Policy":csp});return res.end(statusHtml(state(),config.demo));}
   const asset=assets[path];
   if(asset&&req.method==="GET"&&(!asset.demo||config.demo)){
     try{const bytes=await readFile(asset.url);res.writeHead(200,{...security,...cors,"Content-Type":asset.type,...(asset.type.startsWith("text/html")?{"Content-Security-Policy":csp}:{})});return res.end(bytes);}
     catch{return fail(res,err("not_found",404,"Page asset not found"),cors);}
   }
   if(pageRoutes.has(path)){
     if(!pageOriginAllowed)return fail(res,err("untrusted_origin",403,"Explicit page origin required"));
     if(req.method!=="POST")return fail(res,err("method_not_allowed",405,"Use POST"),cors);
     if(!checkKey(req.headers.authorization,config.pageKey))return fail(res,err("unauthorized",401,"Page key required"),cors);
     const ctrl=new AbortController();let timedOut=false;
     const timer=setTimeout(()=>{timedOut=true;ctrl.abort();},Math.min(config.timeoutMs,10000));
     try{
       const body=await readJson(req,Math.min(config.maxBodyBytes,256*1024),ctrl.signal);
       if(path==="/page/register")return json(res,200,broker.register(origin,body),cors);
       const a=broker.auth(origin,req.headers["x-web-bridge-connection"]);
       if(path==="/page/poll")return json(res,200,{job:broker.poll(a)},cors);
       if(path==="/page/state"){try{broker.owned(a,body.id,body.lease);return json(res,200,{active:true},cors);}catch(e){if(e.code==="job_inactive")return json(res,200,{active:false},cors);throw e;}}
       if(path==="/page/event")return json(res,200,broker.event(a,body),cors);
       if(path==="/page/disconnect"){broker.remove(a);return json(res,200,{ok:true},cors);}
     }catch(e){return fail(res,timedOut?err("timeout",504,"Page control request timed out"):e,cors);}
     finally{clearTimeout(timer);}
   }
   if(!["/v1/models","/v1/page-adapters","/v1/chat/completions"].includes(path))return fail(res,err("not_found",404,"Route not supported in webpage mode"));
   const expected=path==="/v1/chat/completions"?"POST":"GET";
   if(req.method!==expected)return fail(res,err("method_not_allowed",405,"Unsupported method"),{Allow:expected});
   if(!checkKey(req.headers.authorization,config.clientKey))return fail(res,err("unauthorized",401,"Local API key required"),{"WWW-Authenticate":"Bearer"});
   if(path==="/v1/page-adapters")return json(res,200,{object:"list",data:broker.list()});
   if(path==="/v1/models")return json(res,200,{object:"list",data:broker.list().flatMap(a=>a.models.map(m=>({id:m.id,object:"model",created:0,owned_by:a.adapterId})))});
   const ctrl=new AbortController();let timedOut=false,sse;
   const disconnected=()=>{if(!res.writableEnded)ctrl.abort();};res.once("close",disconnected);
   const timer=setTimeout(()=>{timedOut=true;ctrl.abort();},config.timeoutMs);
   try{
     const body=await readJson(req,config.maxBodyBytes,ctrl.signal);
     if(typeof body.model!=="string")throw err("bad_request",400,"Model required");
     const selected=broker.find(body.model);if(!selected)throw err("model_not_available",404,"No connected page advertises this model");
     validateRequest(body,selected.model);
     const sessionId=req.headers["x-web-bridge-session"]??randomUUID();
     if(typeof sessionId!=="string"||!allowedSession.test(sessionId))throw err("bad_session",400,"Invalid session ID");
     if(body.stream)sse=streamResponse(res,body.model);
     const result=await broker.submit(selected.adapter,body,sessionId,ctrl.signal,e=>{if(sse)sse.onEvent(e);});
     if(sse)sse.finish(result.finishReason);else resultResponse(res,body.model,result);
   }catch(e){
     if(res.destroyed)return;
     const failure=timedOut?err("timeout",504,"Page bridge request timed out"):e;
     if(sse)sse.error(failure);else fail(res,failure);
   }finally{clearTimeout(timer);res.removeListener("close",disconnected);}
 });
 server.requestTimeout=Math.max(config.timeoutMs,1000);server.headersTimeout=Math.min(30000,server.requestTimeout);
 return {server,broker,state,start:()=>new Promise((resolve,reject)=>{
  server.once("error",reject);server.listen(config.port,"127.0.0.1",()=>{server.removeListener("error",reject);resolve(server.address());});
 }),stop:()=>new Promise(resolve=>{broker.close();server.close(resolve);server.closeAllConnections();})};
}
