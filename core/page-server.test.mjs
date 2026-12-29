import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import {createPageBridge} from "./page-server.mjs";
import {readPageConfig} from "./page-config.mjs";

const apiKey="synthetic-client-test-key-only-123456";
const pageKey="synthetic-page-test-key-only-654321";
const model=(id,stream=true,tools=false,options=[])=>({id,stream,tools,options});
const delay=ms=>new Promise(r=>setTimeout(r,ms));
async function until(fn,timeout=5000){
 const deadline=Date.now()+timeout;while(Date.now()<deadline){const v=await fn();if(v)return v;await delay(25);}throw Error("Wait timed out");
}
async function fixture(t,overrides={}){
 const config=readPageConfig({WEB_BRIDGE_PORT:"0",WEB_BRIDGE_PAGE_KEY:pageKey,WEB_BRIDGE_API_KEY:apiKey,WEB_BRIDGE_TIMEOUT_MS:"5000",WEB_BRIDGE_PAGE_HEARTBEAT_MS:"3000",...overrides});
 const b=createPageBridge(config);const adr=await b.start();t.after(()=>b.stop());
 const base="http://127.0.0.1:"+adr.port;
 const call=(route,{key=apiKey,body,headers={},method,signal}={})=>fetch(base+route,{method:method||(body!==undefined?"POST":"GET"),headers:{authorization:"Bearer "+key,...(body!==undefined?{"Content-Type":"application/json"}:{}),...headers},...(body!==undefined?{body:JSON.stringify(body)}:{}),signal});
 async function register(adapterId,models,origin=base){
  const r=await call("/page/register",{key:pageKey,headers:{Origin:origin},body:{adapterId,displayName:adapterId,models}});
  assert.equal(r.status,200);const {connectionId}=await r.json();
  const post=(route,body={})=>call(route,{key:pageKey,headers:{Origin:origin,"X-Web-Bridge-Connection":connectionId},body});
  const poll=()=>post("/page/poll").then(r=>r.json()).then(b=>b.job);
  const next=()=>until(poll);
  const event=(job,seq,payload)=>post("/page/event",{id:job.id,lease:job.lease,seq,...payload});
  return {connectionId,post,poll,next,event};
 }
 const chat=(body,signal,sessionId)=>call("/v1/chat/completions",{body,signal,headers:sessionId?{"X-Web-Bridge-Session":sessionId}:{}});
 return {b,base,call,register,chat};
}
const messages=text=>[{role:"user",content:text}];
test("page mode configuration isolates the client key and explicit page origins",()=>{
 assert.throws(()=>readPageConfig({WEB_BRIDGE_API_KEY:apiKey,WEB_BRIDGE_PAGE_KEY:apiKey}),/separate/);
 assert.throws(()=>readPageConfig({WEB_BRIDGE_API_KEY:apiKey,WEB_BRIDGE_PAGE_KEY:pageKey,WEB_BRIDGE_PAGE_ORIGINS:"*"}),/origin/);
 assert.throws(()=>readPageConfig({WEB_BRIDGE_API_KEY:apiKey,WEB_BRIDGE_PAGE_KEY:pageKey,WEB_BRIDGE_PAGE_ORIGINS:"http://example.com"}),/origin/);
 assert.throws(()=>readPageConfig({WEB_BRIDGE_API_KEY:apiKey,WEB_BRIDGE_PAGE_KEY:pageKey,WEB_BRIDGE_PAGE_ORIGINS:"https://example.com/path"}),/origin/);
 assert.equal(readPageConfig({WEB_BRIDGE_API_KEY:apiKey,WEB_BRIDGE_PAGE_KEY:pageKey,WEB_BRIDGE_PAGE_ORIGINS:"https://example.com"}).origins.has("https://example.com"),true);
});
test("registry discovers multiple vendor-neutral IDs, rejects duplicates, and secures separate API and page roles",async t=>{
 const {base,call,register,chat}=await fixture(t);
 assert.deepEqual((await(await call("/v1/models")).json()).data,[]);
 const A=await register("page-a",[model("vendor-a/model"),model("vendor-a/no-stream",false)]);
 await register("page-b",[model("vendor-b/model",true,true)]);
 assert.deepEqual((await(await call("/v1/models")).json()).data.map(x=>x.id),["vendor-a/model","vendor-a/no-stream","vendor-b/model"]);
 const adapters=(await(await call("/v1/page-adapters")).json()).data;
 assert.equal(adapters[1].models[0].tools,true);
 assert.equal((await call("/v1/models",{key:pageKey})).status,401);
 assert.equal((await call("/page/register",{key:apiKey,headers:{Origin:base},body:{adapterId:"bad",displayName:"bad",models:[model("bad-id")]}})).status,401);
 assert.equal((await call("/page/register",{key:pageKey,headers:{Origin:"https://other.invalid"},body:{adapterId:"bad",displayName:"bad",models:[model("bad-id")]}})).status,403);
 assert.equal((await call("/page/register",{key:pageKey,body:{adapterId:"bad",displayName:"bad",models:[model("bad-id")]}})).status,403);
 assert.equal((await call("/page/register",{key:pageKey,headers:{Origin:base},body:{adapterId:"different",displayName:"different",models:[model("vendor-a/model")]}})).status,409);
 const badHost=await new Promise((resolve,reject)=>http.get(base+"/v1/models",{headers:{Host:"example.invalid",Authorization:"Bearer "+apiKey}},r=>{r.resume();resolve(r.statusCode);}).on("error",reject));
 assert.equal(badHost,403);
 assert.equal((await chat({model:"missing",messages:messages("x")})).status,404);
 assert.equal((await chat({model:"vendor-a/no-stream",messages:messages("x"),stream:true})).status,400);
 assert.equal((await chat({model:"vendor-a/model",messages:messages("x"),tools:[]})).status,400);
 assert.equal((await chat({model:"vendor-a/model",messages:messages("x"),temperature:0.3})).status,400);
 assert.equal((await call("/v1/responses",{body:{model:"vendor-a/model"}})).status,404);
 assert.equal((await A.post("/page/disconnect")).status,200);
 assert.deepEqual((await(await call("/v1/models")).json()).data.map(x=>x.id),["vendor-b/model"]);
});
test("explicit cross-origin registration preflight and connection origin binding",async t=>{
 const origin="http://127.0.0.1:34567";
 const {call,register,base}=await fixture(t,{WEB_BRIDGE_PAGE_ORIGINS:origin});
 const pre=await call("/page/register",{method:"OPTIONS",headers:{Origin:origin,"Access-Control-Request-Method":"POST","Access-Control-Request-Headers":"authorization,content-type"}});
 assert.equal(pre.status,204);assert.equal(pre.headers.get("access-control-allow-origin"),origin);
 assert.equal((await call("/page/register",{method:"OPTIONS",headers:{Origin:"https://bad.invalid","Access-Control-Request-Method":"POST"}})).status,403);
 const page=await register("registered-origin",[model("origin-model")],origin);
 assert.equal((await call("/page/poll",{key:pageKey,headers:{Origin:base,"X-Web-Bridge-Connection":page.connectionId},body:{}})).status,401);
 assert.equal((await call("/v1/models",{headers:{Origin:origin}})).status,403);
 assert.equal((await call("/page/adapter.mjs",{headers:{Origin:origin}})).headers.get("access-control-allow-origin"),origin);
});
test("page request and session mapping, non-stream result, real incremental SSE",async t=>{
 const {register,chat}=await fixture(t);
 const a=await register("page-a",[model("vendor-a/text")]);
 const p=chat({model:"vendor-a/text",messages:messages("first")},undefined,"session-A");
 const j=await a.next();assert.equal(j.sessionId,"session-A");assert.equal(j.request.messages[0].content,"first");
 assert.equal((await a.event(j,1,{type:"text",text:"webpage " })).status,200);
 assert.equal((await a.event(j,2,{type:"text",text:"answer"})).status,200);
 assert.equal((await a.event(j,3,{type:"done",finishReason:"stop"})).status,200);
 const answer=await(await p).json();assert.equal(answer.model,"vendor-a/text");assert.equal(answer.choices[0].message.content,"webpage answer");assert.equal(answer.usage,undefined);
 const stream=chat({model:"vendor-a/text",messages:messages("second"),stream:true},undefined,"session-B");
 const k=await a.next();assert.equal(k.sessionId,"session-B");
 await a.event(k,1,{type:"text",text:"segment-one"});const r=await stream;
 assert.match(r.headers.get("content-type"),/text\/event-stream/);
 const reader=r.body.getReader();const head=new TextDecoder().decode((await reader.read()).value);assert.match(head,/segment-one/);assert.doesNotMatch(head,/\[DONE\]/);
 await delay(60);await a.event(k,2,{type:"text",text:"segment-two"});await a.event(k,3,{type:"done"});
 let rest="";while(true){const x=await reader.read();if(x.done)break;rest+=new TextDecoder().decode(x.value);}
 assert.match(rest,/segment-two/);assert.match(rest,/\[DONE\]/);
});
test("native declared tool calls round trip and distinguish unsupported or invalid tool frames",async t=>{
 const {register,chat}=await fixture(t);
 const a=await register("tools-page",[model("vendor-tools",true,true)]);
 const tools=[{type:"function",function:{name:"lookup",parameters:{type:"object"}}}];
 const p=chat({model:"vendor-tools",messages:messages("tool"),tools,stream:true});
 const j=await a.next();
 await a.event(j,1,{type:"tool",callId:"call-1",name:"lookup",arguments:'{"q":"x"}'});
 await a.event(j,2,{type:"done",finishReason:"tool_calls"});
 const r=await p;const events=await r.text();assert.match(events,/"tool_calls"/);assert.match(events,/lookup/);assert.match(events,/"finish_reason":"tool_calls"/);
 const p2=chat({model:"vendor-tools",messages:[{role:"assistant",content:null,tool_calls:[{id:"call-1",type:"function",function:{name:"lookup",arguments:'{"q":"x"}'}}]},{role:"tool",tool_call_id:"call-1",content:"result"}]});
 const k=await a.next();assert.equal(k.request.messages.at(-1).content,"result");await a.event(k,1,{type:"text",text:"interpreted result"});await a.event(k,2,{type:"done"});assert.equal((await(await p2).json()).choices[0].message.content,"interpreted result");
 const p3=chat({model:"vendor-tools",messages:messages("bad"),tools});
 const q=await a.next();assert.equal((await a.event(q,1,{type:"tool",callId:"bad",name:"unexpected",arguments:"{}"})).status,400);assert.equal((await p3).status,502);
});
test("FIFO per adapter, bounded concurrency, cancellation, stale event and no fallback",async t=>{
 const {b,register,chat}=await fixture(t,{WEB_BRIDGE_MAX_CONCURRENT:"1",WEB_BRIDGE_MAX_PENDING:"1"});
 const a=await register("page-a",[model("vendor-a")]);
 const other=await register("page-b",[model("vendor-b")]);
 const p=chat({model:"vendor-a",messages:messages("one")});
 const j=await a.next();
 const cancel=new AbortController();
 const second=chat({model:"vendor-a",messages:messages("cancelled queued")},cancel.signal);second.catch(()=>{});
 await until(()=>b.state().pendingJobs===1);
 assert.equal(await other.poll(),null);
 assert.equal((await chat({model:"vendor-a",messages:messages("overload")})).status,429);
 cancel.abort();await assert.rejects(second);await until(()=>b.state().pendingJobs===0);
 assert.equal((await other.event(j,1,{type:"text",text:"wrong"})).status,410);
 await a.event(j,1,{type:"text",text:"first"});
 await a.event(j,2,{type:"done"});assert.equal((await p).status,200);
 const c=new AbortController();const aborted=chat({model:"vendor-a",messages:messages("running")},c.signal);aborted.catch(()=>{});
 const k=await a.next();c.abort();await assert.rejects(aborted);
 await until(()=>b.state().runningJobs===0);
 assert.deepEqual(await(await a.post("/page/state",{id:k.id,lease:k.lease})).json(),{active:false});
 assert.equal((await a.event(k,1,{type:"text",text:"late"})).status,410);
 assert.equal(await other.poll(),null);
 const next=chat({model:"vendor-a",messages:messages("after")});
 const n=await a.next();assert.equal(n.request.messages[0].content,"after");
 await a.event(n,1,{type:"text",text:"next"});await a.event(n,2,{type:"done"});assert.equal((await next).status,200);
 assert.equal(b.state().cancelledJobs,2);
});
test("rate-limit, timeout, malformed sequence and disconnect never retry",async t=>{
 const {register,chat}=await fixture(t,{WEB_BRIDGE_TIMEOUT_MS:"700",WEB_BRIDGE_PAGE_HEARTBEAT_MS:"3000"});
 const a=await register("page-a",[model("vendor-a")]);
 let p=chat({model:"vendor-a",messages:messages("limit")});let j=await a.next();
 await a.event(j,1,{type:"error",code:"rate_limited",retryAfter:15});
 let r=await p;assert.equal(r.status,429);assert.equal(r.headers.get("retry-after"),"15");assert.equal(await a.poll(),null);
 p=chat({model:"vendor-a",messages:messages("sequence")});j=await a.next();assert.equal((await a.event(j,2,{type:"text",text:"bad"})).status,409);assert.equal((await p).status,502);
 p=chat({model:"vendor-a",messages:messages("timeout")});j=await a.next();r=await p;assert.equal(r.status,504);assert.equal((await a.event(j,1,{type:"text",text:"late"})).status,410);assert.equal(await a.poll(),null);
 p=chat({model:"vendor-a",messages:messages("disconnect")});await a.next();await a.post("/page/disconnect");r=await p;assert.equal(r.status,503);
});
test("heartbeat expiration removes model and fails active request without resending",async t=>{
 const {call,register,chat}=await fixture(t,{WEB_BRIDGE_PAGE_HEARTBEAT_MS:"1000"});
 const a=await register("sleeping-page",[model("sleeping-model")]);
 const p=chat({model:"sleeping-model",messages:messages("x")});await a.next();const r=await p;assert.equal(r.status,503);
 assert.deepEqual((await(await call("/v1/models")).json()).data,[]);
 assert.equal((await a.post("/page/poll")).status,401);
});

test("strict response limits, no conversation or key in health, and an SSE error is never a successful DONE",async t=>{
 const {base,b,call,register,chat}=await fixture(t,{WEB_BRIDGE_MAX_RESPONSE_BYTES:"1024"});
 const a=await register("page-visible",[model("vendor-private",true,false)]);
 const p=chat({model:"vendor-private",messages:messages("private synthetic conversation"),stream:true,n:1,stream_options:{include_usage:false}});
 const j=await a.next();await a.event(j,1,{type:"text",text:"first"});const r=await p;
 assert.equal((await a.event(j,2,{type:"text",text:"x".repeat(1024)})).status,502);
 const body=await r.text();assert.match(body,/"code":"page_protocol_error"/);assert.doesNotMatch(body,/\[DONE\]/);
 const health=await(await call("/health")).text();assert.doesNotMatch(health,/private synthetic conversation|vendor-private|synthetic-client-test-key|synthetic-page-test-key/);
 const html=await(await fetch(base+"/")).text();assert.doesNotMatch(html,/private synthetic conversation|vendor-private|synthetic-client-test-key|synthetic-page-test-key/);
 assert.equal((await chat({model:"vendor-private",messages:messages("x"),n:2})).status,400);
 assert.equal((await chat({model:"vendor-private",messages:messages("x"),stream:true,stream_options:{include_usage:true}})).status,400);
 assert.equal(b.state().failedJobs,1);
});
