import test from "node:test";
import assert from "node:assert/strict";
import {spawn} from "node:child_process";
import {fileURLToPath} from "node:url";
import {startSyntheticUpstream} from "../examples/synthetic-upstream.mjs";

test("actual node core/server.mjs entrypoint starts, authenticates, forwards and serves health",async t=>{
 const clientKey="cli-test-synthetic-key-123456";
 const upstream=await startSyntheticUpstream();
 const proc=spawn(process.execPath,[fileURLToPath(new URL("./server.mjs",import.meta.url))],{env:{...process.env,WEB_BRIDGE_MODE:"api",WEB_BRIDGE_PORT:"0",WEB_BRIDGE_UPSTREAM_URL:upstream.baseUrl,WEB_BRIDGE_API_KEY:clientKey,WEB_BRIDGE_UPSTREAM_API_KEY:""},stdio:["ignore","pipe","pipe"],windowsHide:true});
 t.after(async()=>{if(proc.exitCode===null&&!proc.killed)proc.kill();await upstream.stop();});
 const base=await new Promise((resolve,reject)=>{
   let output="";const limit=setTimeout(()=>reject(Error("CLI did not start")),7000);
   proc.stdout.on("data",b=>{output+=b.toString();const match=output.match(/Web Bridge listening on (http:\/\/127\.0\.0\.1:\d+)/);if(match){clearTimeout(limit);resolve(match[1]);}});
   proc.once("error",e=>{clearTimeout(limit);reject(e);});
   proc.once("exit",c=>{clearTimeout(limit);if(c)reject(Error("CLI exited before test"));});
 });
 let r=await fetch(base+"/health");assert.equal((await r.json()).transport,"authorized_api");
 r=await fetch(base+"/v1/models",{headers:{Authorization:"Bearer "+clientKey}});assert.equal(r.status,200);assert.equal((await r.json()).data[0].id,"demo-text");
 r=await fetch(base+"/v1/chat/completions",{method:"POST",headers:{Authorization:"Bearer "+clientKey,"Content-Type":"application/json"},body:JSON.stringify({model:"demo-text",messages:[{role:"user",content:"CLI synthetic test"}]})});assert.equal(r.status,200);assert.equal((await r.json()).choices[0].message.content,"Synthetic local response");
});
