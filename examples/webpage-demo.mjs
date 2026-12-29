import {randomBytes} from "node:crypto";
import {spawn} from "node:child_process";
import {fileURLToPath} from "node:url";
const key=()=>randomBytes(32).toString("hex");
const clientKey=key(),pageKey=key();
const port=process.env.WEB_BRIDGE_PORT||"3456";
const env={...process.env,WEB_BRIDGE_MODE:"webpage",WEB_BRIDGE_PORT:port,WEB_BRIDGE_API_KEY:clientKey,WEB_BRIDGE_PAGE_KEY:pageKey,WEB_BRIDGE_ENABLE_PAGE_DEMO:"1",WEB_BRIDGE_PAGE_ORIGINS:""};
const child=spawn(process.execPath,[fileURLToPath(new URL("../core/server.mjs",import.meta.url))],{env,stdio:["ignore","pipe","inherit"],windowsHide:true});
let seen="";
child.stdout.on("data",data=>{
 process.stdout.write(data);seen+=data.toString();
 const m=seen.match(/Web Bridge listening on (http:\/\/127\.0\.0\.1:\d+)/);
 if(m){
  child.stdout.removeAllListeners("data");child.stdout.pipe(process.stdout);
  console.log("Offline synthetic webpage demo only. Temporary keys (do not share):\nPage connector key: "+pageKey+"\nLocal API client key: "+clientKey+"\nOpen: "+m[1]+" (A/B demo links)");
 }
});
child.on("error",()=>{console.error("Unable to launch local demo");process.exitCode=1;});
child.on("exit",code=>{process.exitCode=code??0;});
for(const name of ["SIGINT","SIGTERM"])process.on(name,()=>child.kill(name));
