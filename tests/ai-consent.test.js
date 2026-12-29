import {test} from 'node:test';
import assert from 'node:assert/strict';
import {AI_CONSENT_VERSION,hasAIConsent,saveAIConsent} from '../src/ai-consent.js';

function workspace(){
  const records=new Map();
  return {get:(kind,id)=>records.get(kind+':'+id),put:(kind,id,value)=>{records.set(kind+':'+id,value);return value;},remove:(kind,id)=>records.delete(kind+':'+id)};
}

test('AI consent records an explicit versioned decision and can be revoked',()=>{
  const w=workspace(),now=new Date('2026-11-10T12:00:00.000Z');
  assert.equal(hasAIConsent(w),false);
  const accepted=saveAIConsent(w,true,now);
  assert.equal(hasAIConsent(w),true);
  assert.deepEqual(accepted,{accepted:true,version:AI_CONSENT_VERSION,acceptedAt:now.toISOString()});
  assert.deepEqual(saveAIConsent(w,false),{accepted:false,version:AI_CONSENT_VERSION});
  assert.equal(hasAIConsent(w),false);
  assert.throws(()=>saveAIConsent(w,'yes'),/explicit/);
});

test('AI consent from an older policy version is not valid',()=>{
  const w=workspace();
  w.put('settings','aiConsent',{version:AI_CONSENT_VERSION-1,acceptedAt:'2026-01-01T00:00:00.000Z'});
  assert.equal(hasAIConsent(w),false);
});
