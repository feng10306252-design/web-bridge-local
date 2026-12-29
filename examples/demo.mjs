import { randomBytes } from "node:crypto";
import {startSyntheticUpstream} from "./synthetic-upstream.mjs";
import {readConfig} from "../core/api-config.mjs";
import {createBridge} from "../core/server.mjs";
const upstream=await startSyntheticUpstream();
const clientKey=randomBytes(32).toString("hex");
const bridge=createBridge(readConfig({WEB_BRIDGE_PORT:process.env.WEB_BRIDGE_DEMO_PORT||"0",WEB_BRIDGE_UPSTREAM_URL:upstream.baseUrl,WEB_BRIDGE_API_KEY:clientKey}));
const adr=await bridge.start(),base="http://127.0.0.1:"+adr.port;const headers={Authorization:"Bearer "+clientKey,"Content-Type":"application/json"};
const model={model:"demo-text",messages:[{role:"user",content:"synthetic example"}]};
for(const body of [model,{...model,stream:true},{...model,tools:[{type:"function",function:{name:"echo_probe",parameters:{type:"object"}}}]}]){
 const r=await fetch(base+"/v1/chat/completions",{method:"POST",headers,body:JSON.stringify(body)});if(!r.ok)throw Error("Local synthetic test failed");await r.text();
}
const r=await fetch(base+"/v1/models",{headers});if(!r.ok)throw Error("Local synthetic model-list test failed");await r.json();
console.log("Web Bridge DEMO, synthetic local upstream only: "+base+"/");
console.log("4 actual local integrations completed. No real AI service or user data was used.");
const stop=async()=>{await bridge.stop();await upstream.stop();process.exit(0);};for(const sig of ["SIGINT","SIGTERM"])process.on(sig,stop);
