import test from "node:test";
import assert from "node:assert/strict";
import {BridgeQueue} from "./job-queue.mjs";
test("cancelled queued task is dropped before upstream invocation and frees queue slot",async()=>{
 const q=new BridgeQueue({maxConcurrent:1,maxPending:1});
 let release;const first=q.submit(()=>new Promise(r=>release=r));await new Promise(r=>setImmediate(r));
 let invoked=0;const c=new AbortController();
 const queued=q.submit(()=>{invoked++;},c.signal);c.abort();await assert.rejects(queued,e=>e.code==="cancelled");
 const third=q.submit(()=>{invoked++;return "third";});
 release("first");assert.equal(await first,"first");assert.equal(await third,"third");await new Promise(r=>setImmediate(r));assert.equal(invoked,1);assert.equal(q.snapshot().cancelledJobs,1);assert.equal(q.snapshot().runningJobs,0);
});
