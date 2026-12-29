// Maintains the original bridge's FIFO pending/running/completed/failed model.
// Releasing a slot is unconditional; no request is automatically resubmitted.
export class BridgeQueue {
  constructor({maxConcurrent=1,maxPending=8}={}) {
    this.maxConcurrent=maxConcurrent;
    this.maxPending=maxPending;
    this.pending=[];
    this.running=0;
    this.completed=0;
    this.failed=0;
    this.rejected=0;
    this.cancelled=0;
  }
  snapshot() { return {pendingJobs:this.pending.length,runningJobs:this.running,completedJobs:this.completed,failedJobs:this.failed,rejectedJobs:this.rejected,cancelledJobs:this.cancelled}; }
  submit(run, signal) {
    if (signal?.aborted) return Promise.reject(Object.assign(new Error("Request cancelled"),{code:"cancelled"}));
    if (this.running>=this.maxConcurrent && this.pending.length>=this.maxPending) {
      this.rejected++;
      return Promise.reject(Object.assign(new Error("Bridge queue is full"),{code:"queue_full"}));
    }
    return new Promise((resolve,reject)=>{
      const task={run,signal,resolve,reject,cancel:null};
      task.cancel=()=>{
        const idx=this.pending.indexOf(task);
        if(idx>=0){this.pending.splice(idx,1);this.cancelled++;reject(Object.assign(new Error("Request cancelled"),{code:"cancelled"}));}
      };
      signal?.addEventListener("abort",task.cancel,{once:true});
      this.pending.push(task);
      this.drain();
    });
  }
  drain() {
    while(this.running<this.maxConcurrent&&this.pending.length){
      const t=this.pending.shift();
      t.signal?.removeEventListener("abort",t.cancel);
      if(t.signal?.aborted){this.cancelled++;t.reject(Object.assign(new Error("Request cancelled"),{code:"cancelled"}));continue;}
      this.running++;
      Promise.resolve().then(()=>t.run()).then(v=>{if(v?.upstreamError===true)this.failed++;else this.completed++;t.resolve(v);},e=>{if(t.signal?.aborted)this.cancelled++;else this.failed++;t.reject(e);}).finally(()=>{this.running--;this.drain();});
    }
  }
}
