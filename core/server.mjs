import http from "node:http";
import {Readable} from "node:stream";
import {pipeline} from "node:stream/promises";
import {pathToFileURL} from "node:url";
import {readConfig,validClientKey,isTrustedHost} from "./api-config.mjs";
import {BridgeQueue} from "./job-queue.mjs";
import {isExecutorFresh} from "./bridge-policy.mjs";
import {createPageBridge} from "./page-server.mjs";
import {readPageConfig} from "./page-config.mjs";

const routes = new Map([
 ["/v1/models",{method:"GET",suffix:"/models"}],
 ["/v1/chat/completions",{method:"POST",suffix:"/chat/completions"}],
 ["/v1/responses",{method:"POST",suffix:"/responses"}],
 ["/v1/images/generations",{method:"POST",suffix:"/images/generations"}],
 ["/v1/images/edits",{method:"POST",suffix:"/images/edits",multipart:true}],
]);
const noCache={"Cache-Control":"no-store","X-Content-Type-Options":"nosniff","Referrer-Policy":"no-referrer","X-Frame-Options":"DENY"};
function json(res,status,body,extra={}) { if(res.destroyed||res.writableEnded)return; res.writeHead(status,{...noCache,"Content-Type":"application/json; charset=utf-8",...extra});res.end(JSON.stringify(body)); }
const err=(res,status,code,message,extra={})=>json(res,status,{error:{code,message,type:"web_bridge_error"}},extra);
function timeoutError(){return Object.assign(new Error("Request timed out"),{code:"timeout"});}
function readBody(req,maxBytes,signal) {
  const size=Number(req.headers["content-length"]);
  if(Number.isFinite(size)&&size>maxBytes) return Promise.reject(Object.assign(new Error("Request too large"),{code:"body_limit"}));
  return new Promise((resolve,reject)=>{
    const chunks=[];let total=0,done=false;
    function finish(error,value){
      if(done)return;done=true;req.off("data",onData);req.off("end",onEnd);req.off("error",onError);req.off("aborted",onAbort);signal.removeEventListener("abort",onAbort);
      if(error){req.pause();reject(error);}else resolve(value);
    }
    function onData(chunk){total+=chunk.length;if(total>maxBytes)return finish(Object.assign(new Error("Request too large"),{code:"body_limit"}));chunks.push(chunk);}
    function onEnd(){finish(null,Buffer.concat(chunks));}
    function onError(error){finish(error);}
    function onAbort(){finish(timeoutError());}
    if(signal.aborted)return onAbort();
    req.on("data",onData);req.once("end",onEnd);req.once("error",onError);req.once("aborted",onAbort);signal.addEventListener("abort",onAbort,{once:true});
  });
}
function renderStatus(state) {
  const {pendingJobs,runningJobs,completedJobs,failedJobs,rejectedJobs,cancelledJobs}=state;
  const cards=[["等待任务",pendingJobs],["执行中",runningJobs],["成功完成",completedJobs],["执行失败",failedJobs],["拒绝请求",rejectedJobs],["取消任务",cancelledJobs]];
  const grid=cards.map(([label,value])=>`<div class="metric"><span>${label}</span><strong>${value}</strong></div>`).join("");
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta http-equiv="refresh" content="5"><title>Web Bridge · 本地状态</title><style>
  *{box-sizing:border-box}body{font:16px system-ui,"Microsoft YaHei",sans-serif;background:#0b1020;color:#e8ecf3;margin:0}main{max-width:960px;margin:0 auto;padding:44px 24px}.eyebrow{color:#8ca6ce;font-size:12px;letter-spacing:.14em}h1{font-size:40px;margin:12px 0 4px}p{color:#a5b3ca;line-height:1.6}.badge{display:inline-block;background:#173a35;color:#9ef0c3;padding:8px 12px;border-radius:20px;font-weight:600;font-size:13px}.grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px;margin:28px 0}.metric,.card{background:#141b34;border:1px solid #243055;border-radius:12px;padding:20px}.metric span{display:block;color:#a5b3ca}.metric strong{display:block;font-size:32px;margin:7px 0}.card{margin:12px 0}code{color:#bfd9ff}ul{padding-left:20px;line-height:1.9}footer{font-size:12px;color:#8697b2;padding-top:18px}@media(max-width:600px){.grid{grid-template-columns:repeat(2,1fr)}h1{font-size:31px}}
  </style></head><body><main><div class="eyebrow">WEB BRIDGE · 2.1 RC / LOCAL API GATEWAY</div><h1>本地 API 网页桥</h1><span class="badge">🟢 本地服务运行中</span><p>仅监听本机 · 独立本地密钥 · 不读取浏览器登录态 · 使用已授权的 API 上游</p><div class="grid">${grid}</div><section class="card"><h2>上游状态</h2><p>${state.executorConnected?"近期有成功的上游请求":"未检测到近期成功请求（不会自动消耗额度）"} · ${state.lastUpstreamStatus===null?"尚未调用":("最近 HTTP "+state.lastUpstreamStatus)}</p><p>状态页不展示请求内容、上游地址、会话记录或任何密钥。</p></section><section class="card"><h2>支持的 API 路由</h2><ul><li><code>GET /v1/models</code></li><li><code>POST /v1/chat/completions</code>（含上游 SSE / 工具调用）</li><li><code>POST /v1/responses</code>（上游须原生支持）</li><li><code>POST /v1/images/generations</code> / <code>/v1/images/edits</code>（上游须支持）</li></ul></section><footer>本页每 5 秒刷新，仅展示运行计数。所有测试可使用自有本地模拟上游。</footer></main></body></html>`;
}
export function createBridge(config,{fetchImpl=fetch}={}) {
  const queue=new BridgeQueue(config);
  let lastUpstreamStatus=null,lastSuccessAt=null;
  const state=()=>({ok:true,status:"running",version:"2.1.0-rc.1",transport:"authorized_api",localOnly:true,authRequired:true,executorConnected:isExecutorFresh({lastSeenAt:lastSuccessAt},Date.now(),60000),lastUpstreamStatus,...queue.snapshot()});
  const server=http.createServer(async(req,res)=>{
    const adr=server.address();
    if(!adr||!isTrustedHost(req,adr))return err(res,403,"untrusted_origin","Origin or Host is not allowed");
    let path;
    try { const u=new URL(req.url,"http://127.0.0.1"); if(u.search||u.hash||u.origin!=="http://127.0.0.1") return err(res,400,"invalid_url","Invalid request URL"); path=u.pathname; }catch{return err(res,400,"invalid_url","Invalid request URL");}
    if(req.method==="GET"&&path==="/health")return json(res,200,state());
    if(req.method==="GET"&&path==="/"){res.writeHead(200,{...noCache,"Content-Type":"text/html; charset=utf-8","Content-Security-Policy":"default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'"});return res.end(renderStatus(state()));}
    const route=routes.get(path);
    if(!route) return err(res,404,"not_found","Unknown API route");
    if(req.method!==route.method)return err(res,405,"method_not_allowed","Unsupported HTTP method",{"Allow":route.method});
    if(!validClientKey(req.headers.authorization,config.clientKey))return err(res,401,"unauthorized","Local bridge API key required",{"WWW-Authenticate":"Bearer"});
    const ctrl=new AbortController();
    let timedOut=false;
    const close=()=>{if(!res.writableEnded)ctrl.abort();};
    res.once("close",close);
    const timer=setTimeout(()=>{timedOut=true;ctrl.abort();},config.timeoutMs);
    try{
      await queue.submit(async()=>{
        const headers={Accept:"application/json, text/event-stream"};
        if(config.upstreamKey)headers.Authorization="Bearer "+config.upstreamKey;
        let body;
        if(req.method==="POST") {
          const rawType=req.headers["content-type"]||"";
          if(!/^application\/json(?:\s*;|$)/i.test(rawType)&&!(route.multipart&&/^multipart\/form-data\s*;\s*boundary=/i.test(rawType)))throw Object.assign(new Error("Unsupported content type"),{code:"bad_type"});
          body=await readBody(req,config.maxBodyBytes,ctrl.signal);
          if(/^application\/json/i.test(rawType)){
            try{const obj=JSON.parse(body.toString("utf8"));if(!obj||Array.isArray(obj)||typeof obj!=="object")throw Error();}catch{throw Object.assign(new Error("Request must contain a JSON object"),{code:"bad_json"});}
          }
          headers["Content-Type"]=rawType;
        }
        const upstream=await fetchImpl(config.upstream+route.suffix,{method:req.method,headers,body,redirect:"manual",signal:ctrl.signal});
        lastUpstreamStatus=upstream.status;
        if(upstream.status>=300&&upstream.status<400){await upstream.body?.cancel();throw Object.assign(new Error("Upstream redirects are not followed"),{code:"redirect"});}
        if(upstream.ok)lastSuccessAt=new Date().toISOString();
        const out={...noCache,"Content-Type":upstream.headers.get("content-type")||"application/octet-stream"};
        const retry=upstream.headers.get("retry-after"); if(retry)out["Retry-After"]=retry;
        if(upstream.status>=400){
          // No upstream response body is exposed on errors (it may echo private details).
          await upstream.body?.cancel();
          err(res,upstream.status,"upstream_error","Authorized upstream returned HTTP "+upstream.status,retry?{"Retry-After":retry}:{});
          return {upstreamError:true};
        }
        res.writeHead(upstream.status,out);
        if(!upstream.body){res.end();return;}
        await pipeline(Readable.fromWeb(upstream.body),res,{signal:ctrl.signal});
      },ctrl.signal);
    }catch(e){
      if(res.headersSent){if(!res.writableEnded)res.destroy();return;}
      if(res.destroyed)return;
      if(timedOut||e?.code==="timeout")return err(res,504,"timeout","Bridge request timed out");
      if(e?.code==="cancelled")return;
      const codes={queue_full:[429,"Bridge queue is full"],body_limit:[413,"Request body exceeds limit"],bad_type:[415,"Unsupported content type"],bad_json:[400,"Invalid JSON"],redirect:[502,"Upstream redirects are not followed"]};
      const [status,msg]=codes[e?.code]||[502,"Authorized upstream request failed"];
      err(res,status,Object.hasOwn(codes,e?.code)?e.code:"upstream_unavailable",msg,status===413?{"Connection":"close"}:{});
    }finally{clearTimeout(timer);res.removeListener("close",close);}
  });
  server.requestTimeout=Math.max(1000,config.timeoutMs);server.headersTimeout=Math.min(30000,server.requestTimeout);
  return {server,state,queue,start:()=>new Promise((resolve,reject)=>{server.once("error",reject);server.listen(config.port,"127.0.0.1",()=>{server.removeListener("error",reject);resolve(server.address());});}),stop:()=>new Promise(resolve=>server.close(resolve))};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  try{
    const mode=process.env.WEB_BRIDGE_MODE||"api";
    if(!["api","webpage"].includes(mode))throw Object.assign(new Error("Invalid WEB_BRIDGE_MODE"),{name:"ConfigError"});
    const b=mode==="webpage"?createPageBridge(readPageConfig()):createBridge(readConfig());const a=await b.start();console.log("Web Bridge listening on http://127.0.0.1:"+a.port);
    for(const sig of ["SIGINT","SIGTERM"])process.on(sig,()=>b.stop().then(()=>process.exit(0)));
  }catch(e){console.error("Web Bridge startup failed:",e?.name==="ConfigError"||/^(?:Set |Invalid |Upstream |Browser |Use HTTPS)/.test(e?.message||"")?e.message:"Unable to start the local listener");process.exitCode=1;}
}
