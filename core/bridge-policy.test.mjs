import test from "node:test";
import assert from "node:assert/strict";
import {isExecutorFresh,isExecutorReadyForMode,capabilityForMode} from "./bridge-policy.mjs";
test("original executor heartbeat: stale, absent, invalid or future timestamps are not fresh",()=>{
 const now=Date.parse("2026-07-08T00:00:08Z");
 for(const [lastSeenAt,expected] of [[null,false],["bad",false],["2026-07-08T00:00:00Z",false],["2026-07-08T00:00:10Z",false],["2026-07-08T00:00:06Z",true]]){
  assert.equal(isExecutorFresh({lastSeenAt},now,4000),expected);
 }
});
test("preserved readiness policy requires current capability and fresh state",()=>{
 const now=Date.parse("2026-07-08T00:00:08Z");const good={lastSeenAt:"2026-07-08T00:00:07Z",ready:true,mode:"text",capabilities:{text:true}};
 assert.equal(isExecutorReadyForMode(good,"text",now),true);
 assert.equal(isExecutorReadyForMode(good,"t2i",now),false);
 assert.equal(isExecutorReadyForMode({...good,ready:false},"text",now),false);
 assert.equal(capabilityForMode("unknown"),"");
});