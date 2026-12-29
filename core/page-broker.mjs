import {randomUUID} from "node:crypto";

const idPattern=/^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$/;
const validId=v=>typeof v==="string"&&idPattern.test(v);
const shortText=(v,max)=>typeof v==="string"&&v.length>0&&v.length<=max;
const object=v=>v!==null&&typeof v==="object"&&!Array.isArray(v);
const supportsOptions=new Set(["temperature","top_p","max_tokens","max_completion_tokens","stop","seed","frequency_penalty","presence_penalty","response_format","reasoning_effort"]);
const eventErrors=new Set(["adapter_error","rate_limited","unsupported_request","upstream_unavailable"]);
export class PageError extends Error{constructor(code,status,message,retryAfter){super(message);this.code=code;this.status=status;this.retryAfter=retryAfter;}}
const failure=(code,status,msg,retry)=>new PageError(code,status,msg,retry);
export function validateDeclaration(body){
 if(!object(body)||!validId(body.adapterId)||!shortText(body.displayName,80)||!Array.isArray(body.models)||body.models.length<1||body.models.length>32)
   throw failure("bad_declaration",400,"Invalid adapter declaration");
 const seen=new Set();const models=[];
 for(const m of body.models){
   if(!object(m)||!validId(m.id)||seen.has(m.id)||typeof m.stream!=="boolean"||typeof m.tools!=="boolean")
     throw failure("bad_declaration",400,"Invalid or duplicate model capability");
   const options=m.options??[];
   if(!Array.isArray(options)||new Set(options).size!==options.length||options.some(o=>!supportsOptions.has(o)))
     throw failure("bad_declaration",400,"Unknown model parameter");
   seen.add(m.id);models.push({id:m.id,stream:m.stream,tools:m.tools,options:[...options]});
 }
 return {adapterId:body.adapterId,displayName:body.displayName,models};
}
export function validateRequest(body,model){
 if(!object(body)||body.model!==model.id||!Array.isArray(body.messages)||body.messages.length<1||body.messages.length>200
    ||body.stream!==undefined&&typeof body.stream!=="boolean")throw failure("bad_request",400,"A registered model and valid messages are required");
 if(body.stream&&!model.stream)throw failure("unsupported_stream",400,"This page model does not advertise streaming");
 // No silently discarded fields. Explicitly advertised options only.
 const known=new Set(["model","messages","stream","tools","tool_choice","parallel_tool_calls","n","stream_options",...model.options]);
 for(const k of Object.keys(body))if(!known.has(k))throw failure("unsupported_parameter",400,"Parameter is not supported by this page model");
 if(body.n!==undefined&&body.n!==1)throw failure("unsupported_parameter",400,"Only one completion per webpage request is supported");
 if(body.stream_options!==undefined&&(!body.stream||!object(body.stream_options)||Object.keys(body.stream_options).some(k=>k!=="include_usage")||body.stream_options.include_usage!==false))throw failure("unsupported_parameter",400,"Page mode does not manufacture usage statistics");
 if((body.tools!==undefined||body.tool_choice!==undefined||body.parallel_tool_calls!==undefined)&&!model.tools)
   throw failure("unsupported_tools",400,"This page model does not advertise native tool calls");
 if(body.tools!==undefined&&(!Array.isArray(body.tools)||body.tools.length>64||body.tools.some(t=>!object(t)||t.type!=="function"||!object(t.function)||!validId(t.function.name))))
   throw failure("bad_tools",400,"Invalid function tools");
 if(body.tools&&new Set(body.tools.map(t=>t.function.name)).size!==body.tools.length)throw failure("bad_tools",400,"Duplicate tool names");
 if(body.tool_choice!==undefined){
   if(typeof body.tool_choice==="string"){if(!["none","auto","required"].includes(body.tool_choice))throw failure("bad_tools",400,"Invalid tool choice");}
   else if(!object(body.tool_choice)||body.tool_choice.type!=="function"||!body.tools?.some(t=>t.function.name===body.tool_choice.function?.name))throw failure("bad_tools",400,"Invalid tool choice");
 }
 if(body.parallel_tool_calls!==undefined&&typeof body.parallel_tool_calls!=="boolean")throw failure("bad_tools",400,"Invalid parallel tool flag");
 for(const m of body.messages){
   if(!object(m)||!["system","developer","user","assistant","tool"].includes(m.role)
     ||!(typeof m.content==="string"||m.role==="assistant"&&m.content===null&&Array.isArray(m.tool_calls)))
      throw failure("bad_messages",400,"Webpage mode currently supports text messages and native function tools only");
   if((m.role==="tool"||m.tool_calls!==undefined)&&!model.tools)throw failure("unsupported_tools",400,"This page model does not advertise native tool messages");
   if(m.role==="tool"&&!shortText(m.tool_call_id,128))throw failure("bad_messages",400,"Tool message needs tool_call_id");
   if(m.tool_calls!==undefined&&(!Array.isArray(m.tool_calls)||m.tool_calls.length>64||m.tool_calls.some(t=>!object(t)||t.type!=="function"||!shortText(t.id,128)||!object(t.function)||!validId(t.function.name)||typeof t.function.arguments!=="string")))throw failure("bad_messages",400,"Invalid tool call history");
   for(const k of Object.keys(m))if(!["role","content","name","tool_call_id","tool_calls"].includes(k))throw failure("bad_messages",400,"Unsupported message field");
 }
 return body;
}
export class PageBroker {
 constructor(config){
   this.config=config;this.adapters=new Map();this.jobs=new Map();this.pending=[];this.running=0;
   this.completed=0;this.failed=0;this.rejected=0;this.cancelled=0;
   this.timer=setInterval(()=>this.sweep(),Math.min(500,Math.max(100,Math.floor(config.heartbeatMs/4))));this.timer.unref();
 }
 sweep(){
   const now=Date.now();
   for(const a of [...this.adapters.values()])if(now-a.seen>this.config.heartbeatMs)this.remove(a,"adapter_disconnected");
 }
 snapshot(){
   this.sweep();
   return {pendingJobs:this.pending.length,runningJobs:this.running,completedJobs:this.completed,failedJobs:this.failed,rejectedJobs:this.rejected,cancelledJobs:this.cancelled,connectedAdapters:this.adapters.size,availableModels:[...this.adapters.values()].reduce((n,a)=>n+a.models.length,0)};
 }
 list(){ this.sweep();return [...this.adapters.values()].map(a=>({adapterId:a.adapterId,displayName:a.displayName,models:a.models})); }
 find(modelId){ this.sweep();for(const a of this.adapters.values()){const m=a.models.find(m=>m.id===modelId);if(m)return {adapter:a,model:m};}return null; }
 register(origin,body){
   this.sweep();const d=validateDeclaration(body);
   if(this.adapters.size>=this.config.maxAdapters)throw failure("adapter_limit",429,"Adapter limit reached");
   for(const a of this.adapters.values())if(a.adapterId===d.adapterId||a.models.some(m=>d.models.some(x=>x.id===m.id)))throw failure("adapter_conflict",409,"Adapter or model ID already connected; disconnect it first");
   const a={...d,connectionId:randomUUID(),origin,seen:Date.now(),active:null};this.adapters.set(a.connectionId,a);
   return {connectionId:a.connectionId,heartbeatMs:this.config.heartbeatMs,models:a.models};
 }
 auth(origin,connectionId){
   this.sweep();const a=this.adapters.get(connectionId);
   if(!a||a.origin!==origin)throw failure("adapter_not_connected",401,"Adapter connection is not valid");
   a.seen=Date.now();return a;
 }
 remove(a,code="adapter_disconnected"){
   this.adapters.delete(a.connectionId);
   for(const j of [...this.jobs.values()])if(j.adapter===a)this.finish(j,failure(code,503,"Authorized page adapter disconnected; request was not retried"));
 }
 submit(adapter,body,sessionId,signal,onEvent){
   if(signal.aborted)return Promise.reject(failure("cancelled",499,"Request cancelled"));
   if(!this.adapters.has(adapter.connectionId))return Promise.reject(failure("adapter_disconnected",503,"Page adapter is not connected"));
   if(this.pending.length>=this.config.maxPending+Math.max(0,this.config.maxConcurrent-this.running)){
     this.rejected++;return Promise.reject(failure("queue_full",429,"Page bridge queue is full"));
   }
   return new Promise((resolve,reject)=>{
     const job={id:randomUUID(),adapter,body,sessionId,signal,onEvent,resolve,reject,lease:null,state:"pending",seq:0,content:"",tools:[],bytes:0,abort:null};
     job.abort=()=>this.finish(job,failure("cancelled",499,"Request cancelled"));
     signal.addEventListener("abort",job.abort,{once:true});this.jobs.set(job.id,job);this.pending.push(job);
     if(signal.aborted)job.abort();
   });
 }
 poll(a){
   if(a.active)return null;
   if(this.running>=this.config.maxConcurrent)return null;
   const i=this.pending.findIndex(j=>j.adapter===a);
   if(i<0)return null;
   const j=this.pending.splice(i,1)[0];j.state="running";j.lease=randomUUID();a.active=j.id;this.running++;
   return {id:j.id,lease:j.lease,sessionId:j.sessionId,request:j.body};
 }
 owned(a,id,lease){
   const j=this.jobs.get(id);if(!j||j.adapter!==a||j.lease!==lease||j.state!=="running")throw failure("job_inactive",410,"This task is no longer active");
   return j;
 }
 event(a,body){
   if(!object(body)||typeof body.id!=="string"||typeof body.lease!=="string")throw failure("bad_event",400,"Invalid page event");
   const j=this.owned(a,body.id,body.lease);
   try{
     if(!Number.isSafeInteger(body.seq)||body.seq!==j.seq+1)throw failure("event_sequence",409,"Invalid or repeated event sequence");
     let message;
     switch(body.type){
      case "text":{
       if(typeof body.text!=="string"||!body.text||Buffer.byteLength(body.text)>65536)throw failure("bad_event",400,"Invalid page text event");
       j.bytes+=Buffer.byteLength(body.text);if(j.bytes>this.config.maxResponseBytes)throw failure("response_limit",502,"Page response exceeds limit");
       j.content+=body.text;message={type:"text",text:body.text};break;
      }
      case "tool":{
       const model=j.adapter.models.find(m=>m.id===j.body.model);
       if(!model?.tools||!Array.isArray(j.body.tools)||j.body.tool_choice==="none"||!validId(body.callId)||!validId(body.name)
        ||!j.body.tools.some(t=>t.function.name===body.name)||typeof body.arguments!=="string"||j.tools.some(x=>x.id===body.callId)||j.tools.length>=64
        ||(j.body.parallel_tool_calls===false&&j.tools.length>0)|| (object(j.body.tool_choice)&&j.body.tool_choice.function?.name!==body.name))
        throw failure("bad_tool_event",400,"Page returned an unadvertised or invalid function tool call");
       try{if(!object(JSON.parse(body.arguments)))throw Error();}catch{throw failure("bad_tool_event",400,"Function arguments must be a JSON object");}
       j.bytes+=Buffer.byteLength(body.arguments);if(j.bytes>this.config.maxResponseBytes)throw failure("response_limit",502,"Page response exceeds limit");
       const tool={id:body.callId,type:"function",function:{name:body.name,arguments:body.arguments}};
       j.tools.push(tool);message={type:"tool",tool,index:j.tools.length-1};break;
      }
      case "done":{
       const reason=body.finishReason??(j.tools.length?"tool_calls":"stop");
       if(!["stop","length","tool_calls"].includes(reason)||(j.tools.length>0)!==(reason==="tool_calls")||(j.body.tool_choice==="required"&&!j.tools.length)||(object(j.body.tool_choice)&&!j.tools.length))throw failure("bad_event",400,"Invalid finish reason");
       j.seq=body.seq;this.finish(j,null,{content:j.content,tools:j.tools,finishReason:reason});return {ok:true};
      }
      case "error":{
       if(!eventErrors.has(body.code))throw failure("bad_event",400,"Invalid page error");
       const status={adapter_error:502,rate_limited:429,unsupported_request:400,upstream_unavailable:503}[body.code];
       const retry=body.code==="rate_limited"&&Number.isInteger(body.retryAfter)&&body.retryAfter>=0&&body.retryAfter<=86400?body.retryAfter:undefined;
       j.seq=body.seq;this.finish(j,failure(body.code,status,"Authorized page returned "+body.code,retry));return {ok:true};
      }
      default:throw failure("bad_event",400,"Unknown page event");
     }
     j.seq=body.seq;j.onEvent(message);return {ok:true};
   }catch(e){
     // A malformed completion must not be retried or run on a different page.
     this.finish(j,failure("page_protocol_error",502,"Page adapter returned an invalid event"));throw e;
   }
 }
 finish(j,error,result){
   if(!this.jobs.has(j.id))return;
   this.jobs.delete(j.id);j.signal.removeEventListener("abort",j.abort);
   if(j.state==="pending"){const i=this.pending.indexOf(j);if(i>=0)this.pending.splice(i,1);}
   else if(j.state==="running"){this.running--;if(j.adapter.active===j.id)j.adapter.active=null;}
   j.state="finished";
   if(error){if(error.code==="cancelled")this.cancelled++;else this.failed++;j.reject(error);}
   else{this.completed++;j.resolve(result);}
 }
 close(){
  clearInterval(this.timer);for(const a of [...this.adapters.values()])this.remove(a);
 }
}
