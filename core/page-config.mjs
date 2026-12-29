import {timingSafeEqual} from "node:crypto";

class PageConfigError extends Error { constructor(message){super(message);this.name="ConfigError";} }
const number=(env,name,fallback,min,max)=>{
 const v=env[name];if(v===undefined||v==="")return fallback;
 const n=Number(v);if(!Number.isInteger(n)||n<min||n>max)throw new PageConfigError("Invalid "+name);return n;
};
const key=(env,name)=>{
 const k=env[name]||"";if(k.length<24||/\s/.test(k)||k.length>512)throw new PageConfigError("Set a separate random "+name+" (24-512 non-whitespace characters)");return k;
};
export function readPageConfig(env=process.env){
 const clientKey=key(env,"WEB_BRIDGE_API_KEY"),pageKey=key(env,"WEB_BRIDGE_PAGE_KEY");
 if(pageKey===clientKey)throw new PageConfigError("Page and client keys must be separate");
 const origins=new Set();
 for(const raw of (env.WEB_BRIDGE_PAGE_ORIGINS||"").split(",").map(s=>s.trim()).filter(Boolean)){
   let u;try{u=new URL(raw);}catch{throw new PageConfigError("Invalid page origin");}
   if(u.origin!==raw||u.username||u.password||u.pathname!=="/"||u.search||u.hash
       ||!(u.protocol==="https:"||u.protocol==="http:"&&["127.0.0.1","localhost","[::1]"].includes(u.hostname)))
      throw new PageConfigError("Use exact HTTPS or loopback HTTP page origins");
   origins.add(u.origin);
 }
 return {clientKey,pageKey,origins,port:number(env,"WEB_BRIDGE_PORT",3456,0,65535),
   maxConcurrent:number(env,"WEB_BRIDGE_MAX_CONCURRENT",2,1,16),
   maxPending:number(env,"WEB_BRIDGE_MAX_PENDING",8,0,128),
   timeoutMs:number(env,"WEB_BRIDGE_TIMEOUT_MS",120000,500,600000),
   maxBodyBytes:number(env,"WEB_BRIDGE_MAX_BODY_BYTES",2*1024*1024,1024,32*1024*1024),
   maxResponseBytes:number(env,"WEB_BRIDGE_MAX_RESPONSE_BYTES",2*1024*1024,1024,32*1024*1024),
   heartbeatMs:number(env,"WEB_BRIDGE_PAGE_HEARTBEAT_MS",12000,1000,60000),
   maxAdapters:number(env,"WEB_BRIDGE_MAX_PAGE_ADAPTERS",8,1,32),
   demo:env.WEB_BRIDGE_ENABLE_PAGE_DEMO==="1"};
}
export function checkKey(header,expected){
 if(typeof header!=="string"||!header.startsWith("Bearer "))return false;
 const a=Buffer.from(header.slice(7)),b=Buffer.from(expected);
 return a.length===b.length&&timingSafeEqual(a,b);
}
export const loopbackHost=(host,port)=>["127.0.0.1:"+port,"localhost:"+port,...(port===80?["127.0.0.1","localhost"]:[])].includes(host);
export const allowedPageOrigin=(origin,port,origins)=>typeof origin==="string"&&(origin==="http://127.0.0.1:"+port||origin==="http://localhost:"+port||origins.has(origin));
