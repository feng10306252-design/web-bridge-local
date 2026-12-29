import test from "node:test";
import assert from "node:assert/strict";
import {createBridge} from "./server.mjs";
import {readConfig} from "./api-config.mjs";
import {startSyntheticUpstream} from "../examples/synthetic-upstream.mjs";
import http from "node:http";
const clientKey="local-client-only-synthetic-1234",upKey="synthetic-upstream-key";
const auth={Authorization:"Bearer "+clientKey};
async function boot(t,config={}){
 const calls=[];const upstream=await startSyntheticUpstream({expectedKey:upKey,onRequest:r=>calls.push(r)});
 const bridge=createBridge(readConfig({WEB_BRIDGE_PORT:"0",WEB_BRIDGE_UPSTREAM_URL:upstream.baseUrl,WEB_BRIDGE_API_KEY:clientKey,WEB_BRIDGE_UPSTREAM_API_KEY:upKey,WEB_BRIDGE_TIMEOUT_MS:"5000",...config}));
 const adr=await bridge.start();
 t.after(async()=>{await bridge.stop();await upstream.stop();});
 return {base:"http://127.0.0.1:"+adr.port,bridge,calls};
}
const post=(base,suffix,body,headers={})=>fetch(base+suffix,{method:"POST",headers:{...auth,"Content-Type":"application/json",...headers},body:JSON.stringify(body)});
const chat={model:"demo-text",messages:[{role:"user",content:"synthetic"}]};
test("standard routes: real local HTTP, model list, chat, tools, SSE, Responses and image routes",async t=>{
 const {base,calls}=await boot(t);
 let r=await fetch(base+"/v1/models",{headers:auth});assert.equal(r.status,200);assert.equal((await r.json()).data[0].id,"demo-text");
 r=await post(base,"/v1/chat/completions",chat);assert.equal(r.status,200);assert.equal((await r.json()).choices[0].message.content,"Synthetic local response");
 r=await post(base,"/v1/chat/completions",{...chat,tools:[{type:"function",function:{name:"echo_probe",parameters:{type:"object"}}}]});
 assert.equal((await r.json()).choices[0].message.tool_calls[0].function.name,"echo_probe");
 r=await post(base,"/v1/chat/completions",{...chat,stream:true});assert.match(r.headers.get("content-type"),/text\/event-stream/);assert.match(await r.text(),/\[DONE\]/);
 r=await post(base,"/v1/responses",{model:"demo-text",input:"synthetic"});assert.equal((await r.json()).object,"response");
 r=await post(base,"/v1/images/generations",{model:"demo-text",prompt:"synthetic"});assert.equal(r.status,200);await r.json();
 const form=new FormData();form.append("model","demo-text");form.append("prompt","synthetic");form.append("image",new Blob(["fixture"],{type:"image/png"}),"fixture.png");
 r=await fetch(base+"/v1/images/edits",{method:"POST",headers:auth,body:form});assert.equal(r.status,200);await r.json();
 assert.equal(calls.length,7);assert.ok(calls.every(c=>c.headers.authorization==="Bearer "+upKey));assert.ok(calls.every(c=>c.headers.cookie===undefined));
 const health=await (await fetch(base+"/health")).json();assert.equal(health.ok,true);assert.equal(health.executorConnected,true);assert.equal(health.completedJobs,7);
 const status=await(await fetch(base+"/")).text();assert.match(status,/本地 API 网页桥/);assert.ok(!status.includes(clientKey)&&!status.includes(upKey));
});
test("reject unknown routes, wrong authentication, cross-site browser and DNS-rebinding requests",async t=>{
 const {base,calls}=await boot(t);
 for(const opts of [{},{headers:{Authorization:"Bearer invalid"}},{headers:{Authorization:"Bearer "+upKey}}]){const r=await fetch(base+"/v1/models",opts);assert.equal(r.status,401);assert.equal(r.headers.get("access-control-allow-origin"),null);}
 let r=await fetch(base+"/v1/models",{headers:{...auth,Origin:"https://example.invalid"}});assert.equal(r.status,403);
 r=await new Promise((resolve,reject)=>{http.get(base+"/health",{headers:{Host:"evil.invalid"}},x=>{x.resume();resolve(x);}).on("error",reject);});assert.equal(r.statusCode,403);
 r=await fetch(base+"/v1/private",{headers:auth});assert.equal(r.status,404);assert.equal(calls.length,0);
});
test("do not expose upstream secrets: preserve HTTP 429 / retry-after and reject redirects",async t=>{
 const {base,calls}=await boot(t);
 let r=await post(base,"/v1/chat/completions",{...chat,model:"demo-rate"});assert.equal(r.status,429);assert.equal(r.headers.get("retry-after"),"3");assert.equal((await r.json()).error.code,"upstream_error");
 r=await post(base,"/v1/chat/completions",{...chat,model:"demo-redirect"});assert.equal(r.status,502);assert.equal((await r.json()).error.code,"redirect");assert.equal(calls.length,2);
});
test("bounded body and validation: large/invalid/incorrect content type never reaches upstream",async t=>{
 const {base,calls}=await boot(t,{WEB_BRIDGE_MAX_BODY_BYTES:"1024"});
 let r=await post(base,"/v1/chat/completions",{...chat,big:"a".repeat(2048)});assert.equal(r.status,413);
 r=await fetch(base+"/v1/chat/completions",{method:"POST",headers:{...auth,"Content-Type":"application/json"},body:"INVALID"});assert.equal(r.status,400);
 r=await fetch(base+"/v1/chat/completions",{method:"POST",headers:{...auth,"Content-Type":"text/plain"},body:"invalid"});assert.equal(r.status,415);
 assert.equal(calls.length,0);
});
test("FIFO bounded queue: no duplicate upstream calls and 429 when admission is full",async t=>{
 const {base,bridge,calls}=await boot(t,{WEB_BRIDGE_MAX_CONCURRENT:"1",WEB_BRIDGE_MAX_PENDING:"1"});
 const a=post(base,"/v1/chat/completions",{...chat,model:"demo-slow"}); 
 for(let i=0;i<100&&!bridge.state().runningJobs;i++)await new Promise(r=>setTimeout(r,10));
 const b=post(base,"/v1/chat/completions",chat);
 for(let i=0;i<100&&!bridge.state().pendingJobs;i++)await new Promise(r=>setTimeout(r,10));
 const overload=await post(base,"/v1/chat/completions",chat);assert.equal(overload.status,429);
 assert.equal((await a).status,200);assert.equal((await b).status,200);
 assert.equal(calls.length,2);assert.equal(calls[0].body.model,"demo-slow");assert.equal(calls[1].body.model,"demo-text");
});
test("timeout cancels without resubmitting request",async t=>{
 const {base,calls}=await boot(t,{WEB_BRIDGE_TIMEOUT_MS:"500"});
 const r=await post(base,"/v1/chat/completions",{...chat,model:"demo-slow"});assert.equal(r.status,504);assert.equal(calls.length,1);
});
test("config rejects webpage-session endpoints, cleartext remote and missing/separate credential errors",()=>{
 const base={WEB_BRIDGE_API_KEY:clientKey,WEB_BRIDGE_UPSTREAM_API_KEY:upKey};
 for(const url of ["https://chatgpt.com/backend-api","https://chat.openai.com/v1","https://chatgpt.com./v1","https://a.example/backend%2Dapi/v1","http://example.org/v1","https://a.example/v1?key=private","https://a.example/backend-api/v1","https://user:pass@example.com/v1"]) assert.throws(()=>readConfig({...base,WEB_BRIDGE_UPSTREAM_URL:url}));
 assert.throws(()=>readConfig({...base,WEB_BRIDGE_UPSTREAM_URL:"https://a.example/v1",WEB_BRIDGE_UPSTREAM_API_KEY:""}));
 assert.throws(()=>readConfig({...base,WEB_BRIDGE_UPSTREAM_URL:"http://127.0.0.1:1234/v1",WEB_BRIDGE_UPSTREAM_API_KEY:clientKey}));
});
