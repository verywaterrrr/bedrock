import {randomUUID} from 'node:crypto';
const terminal=new Set(['succeeded','failed','cancelled']);
export class JobQueue{
 constructor(w){this.w=w;this.handlers=new Map();this.active=new Map();this.waiters=new Map();this.controllers=new Map();this.closeWaiters=[];this.closing=false;for(const job of w.records('backgroundJob'))if(job.status==='cancelling'){w.put('backgroundJob',job.id,{...job,status:'cancelled',stage:'Cancelled before restart',updated:new Date().toISOString()});}else if(job.status==='running')w.put('backgroundJob',job.id,{...job,status:'queued',stage:'Recovering after restart',updated:new Date().toISOString()});}
 register(kind,handler){this.handlers.set(kind,handler);this.pump(kind);}
 enqueueJob({kind,input={},dedupeKey=kind}){
  if(!this.handlers.has(kind))throw Error('Unknown background task');
  const existing=this.w.records('backgroundJob').find(j=>j.kind===kind&&j.dedupeKey===dedupeKey&&!terminal.has(j.status));
  const job=existing||{id:randomUUID(),kind,input,dedupeKey,status:'queued',stage:'Waiting',attempts:0,created:new Date().toISOString(),updated:new Date().toISOString()};
  if(!existing)this.w.put('backgroundJob',job.id,job);
  let completion=this.waiters.get(job.id)?.promise;
  if(!completion){let resolve,reject;completion=new Promise((a,b)=>{resolve=a;reject=b;});completion.catch(()=>{});this.waiters.set(job.id,{promise:completion,resolve,reject});}
  this.pump(kind);return {job,completion};
 }
 async pump(kind){
  if(this.closing||this.active.has(kind))return;this.active.set(kind,true);
  try{while(!this.closing){let job=this.w.records('backgroundJob').filter(j=>j.kind===kind&&j.status==='queued').sort((a,b)=>a.created.localeCompare(b.created))[0];if(!job)break;
   const controller=new AbortController();this.controllers.set(job.id,controller);
   const update=values=>{job={...job,...values,updated:new Date().toISOString()};this.w.put('backgroundJob',job.id,job);};
   update({status:'running',attempts:job.attempts+1,stage:'Starting',error:null});
   try{const output=await this.handlers.get(kind)(job.input,{signal:controller.signal,stage:stage=>update({stage}),progress:progress=>update({progress})});controller.signal.throwIfAborted();update({status:'succeeded',stage:'Finished',output,completed:new Date().toISOString()});this.waiters.get(job.id)?.resolve(output);}
   catch(error){if(this.closing){update({status:this.w.get('backgroundJob',job.id)?.status==='cancelled'?'cancelled':'queued',stage:'Paused for restart'});}else update({status:controller.signal.aborted?'cancelled':'failed',stage:controller.signal.aborted?'Cancelled':'Needs attention',error:error.message,completed:new Date().toISOString()});this.waiters.get(job.id)?.reject(error);}
   finally{this.controllers.delete(job.id);this.waiters.delete(job.id);}
  }}finally{this.active.delete(kind);if(this.closing&&!this.active.size)for(const resolve of this.closeWaiters.splice(0))resolve();}
 }
 cancel(id){const job=this.w.get('backgroundJob',id);if(!job)throw Error('Task not found');if(terminal.has(job.status))return job;const active=this.controllers.get(id);if(active){const result=this.w.put('backgroundJob',id,{...job,status:'cancelling',stage:'Cancelling',updated:new Date().toISOString()});active.abort(Error('Task cancelled'));return result;}const result=this.w.put('backgroundJob',id,{...job,status:'cancelled',stage:'Cancelled',completed:new Date().toISOString(),updated:new Date().toISOString()});this.waiters.get(id)?.reject(Error('Task cancelled'));this.waiters.delete(id);return result;}
 retry(id){const job=this.w.get('backgroundJob',id);if(!job||!terminal.has(job.status))throw Error('Choose a finished task to retry');return this.enqueueJob({kind:job.kind,input:job.input,dedupeKey:job.dedupeKey});}
 close(){this.closing=true;for(const [id,controller] of this.controllers){const job=this.w.get('backgroundJob',id);this.w.put('backgroundJob',id,{...job,status:job.status==='cancelling'?'cancelled':'queued',stage:'Paused for restart',updated:new Date().toISOString()});controller.abort(Error('Bedrock restarting'));}if(!this.active.size)return Promise.resolve();return new Promise(resolve=>this.closeWaiters.push(resolve));}
}
