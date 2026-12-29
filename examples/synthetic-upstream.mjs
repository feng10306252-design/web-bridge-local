import http from "node:http";
export function startSyntheticUpstream({port=0,expectedKey="",onRequest=()=>{}}={}){
 const server=http.createServer(async(req,res)=>{
   const chunks=[];for await(const ch of req)chunks.push(ch);const raw=Buffer.concat(chunks);
   let b={};if(raw.length&&req.headers["content-type"]?.startsWith("application/json"))try{b=JSON.parse(raw);}catch{}
   onRequest({path:req.url,headers:req.headers,body:b,raw});
   const json=(s,x,h={})=>{res.writeHead(s,{"Content-Type":"application/json",...h});res.end(JSON.stringify(x));};
   if(expectedKey&&req.headers.authorization!=="Bearer "+expectedKey)return json(401,{error:"bad synthetic upstream auth"});
   if(req.url==="/v1/models")return json(200,{object:"list",data:[{id:"demo-text",object:"model"}]});
   if(b.model==="demo-rate")return json(429,{error:"synthetic rate limit"},{"Retry-After":"3"});
   if(b.model==="demo-redirect"){res.writeHead(302,{Location:"http://127.0.0.1:1/forbidden"});res.end();return;}
   if(b.model==="demo-slow")await new Promise(r=>setTimeout(r,800));
   if(req.url==="/v1/chat/completions"){
     const answer=b.tools?.length?{role:"assistant",content:null,tool_calls:[{id:"local-demo-call",type:"function",function:{name:"echo_probe",arguments:'{"value":"synthetic"}'}}]}:{role:"assistant",content:"Synthetic local response"};
     if(b.stream){res.writeHead(200,{"Content-Type":"text/event-stream"});res.write('data: '+JSON.stringify({choices:[{delta:{content:"Synthetic "}}]})+'\n\n');return res.end('data: '+JSON.stringify({choices:[{delta:{content:"stream"},finish_reason:"stop"}]})+'\n\ndata: [DONE]\n\n');}
     return json(200,{id:"demo-response",object:"chat.completion",model:b.model,choices:[{index:0,message:answer,finish_reason:b.tools?.length?"tool_calls":"stop"}]});
   }
   if(req.url==="/v1/responses")return json(200,{id:"demo-native-response",object:"response",output:[{type:"message",role:"assistant",content:[{type:"output_text",text:"Synthetic native Responses API"}]}]});
   if(req.url==="/v1/images/generations"||req.url==="/v1/images/edits")return json(200,{created:1,data:[{b64_json:"ZGVtby1maXh0dXJlLW9ubHk="}]});
   return json(404,{error:"synthetic endpoint not found"});
 });
 return new Promise((resolve,reject)=>{server.once("error",reject);server.listen(port,"127.0.0.1",()=>resolve({server,baseUrl:"http://127.0.0.1:"+server.address().port+"/v1",stop:()=>new Promise(r=>server.close(r))}));});
}
