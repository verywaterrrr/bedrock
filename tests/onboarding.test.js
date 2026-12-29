import test from 'node:test';
import assert from 'node:assert/strict';
import {completeOnboarding,getOnboardingState} from '../src/onboarding.js';
import {shouldShowWelcome,welcomeServiceMessage} from '../web/onboarding.js';

function fakeWorkspace(initial=[]){
  const records=new Map(initial.map(([kind,id,value])=>[`${kind}:${id}`,value]));
  return {get:(kind,id)=>records.get(`${kind}:${id}`),put:(kind,id,value)=>{records.set(`${kind}:${id}`,value);return value;},remove:(kind,id)=>records.delete(`${kind}:${id}`),records};
}

test('new workspace receives detected time zone and remains incomplete until explicitly finished',()=>{
  const workspace=fakeWorkspace();
  assert.deepEqual(getOnboardingState(workspace,'Asia/Hong_Kong'),{version:1,complete:false,timezone:'Asia/Hong_Kong'});
});

test('completing onboarding saves time zone and preserves existing Canvas settings without granting AI consent',()=>{
  const workspace=fakeWorkspace([['settings','canvas',{base:'https://canvas.example.edu',courses:[{id:1,folder:'STUDIES/Example'}],enabled:true}],['settings','aiConsent',undefined]]);
  const result=completeOnboarding(workspace,{timezone:'Europe/London',now:new Date('2026-11-10T00:00:00Z')});
  assert.deepEqual(result,{version:1,complete:true,timezone:'Europe/London'});
  assert.deepEqual(workspace.get('settings','canvas'),{base:'https://canvas.example.edu',courses:[{id:1,folder:'STUDIES/Example'}],enabled:true,timezone:'Europe/London'});
  assert.deepEqual(workspace.get('settings','general'),{timezone:'Europe/London',onboardingVersion:1,onboardingCompletedAt:'2026-11-10T00:00:00.000Z'});
  assert.equal(workspace.get('settings','aiConsent'),undefined);
  assert.equal(getOnboardingState(workspace,'UTC').complete,true);
});

test('invalid time zones do not partially mark onboarding complete',()=>{
  const workspace=fakeWorkspace();
  assert.throws(()=>completeOnboarding(workspace,{timezone:'Mars/Olympus'}),/valid IANA time zone/);
  assert.equal(workspace.get('settings','general'),undefined);
  assert.equal(workspace.get('settings','canvas'),undefined);
});

test('welcome visibility is per-load dismissible and stays hidden after persisted completion',()=>{
  assert.equal(shouldShowWelcome({complete:false}),true);
  assert.equal(shouldShowWelcome({complete:false},{dismissed:true}),false);
  assert.equal(shouldShowWelcome({complete:true}),false);
  assert.equal(shouldShowWelcome(null),true);
});

test('welcome explains AI availability and separate consent accurately',()=>{
  assert.match(welcomeServiceMessage('needs-configuration'),/not connected yet/);
  assert.match(welcomeServiceMessage('needs-configuration'),/remain blocked/);
  assert.match(welcomeServiceMessage('configured'),/configured/);
  assert.match(welcomeServiceMessage('configured'),/consent is separate/);
});
