import {deviceTimeZone,validateTimeZone} from './zoned-time.js';

export const ONBOARDING_VERSION=1;

export function getOnboardingState(workspace,detectedTimeZone=deviceTimeZone()){
  const general=workspace.get('settings','general')||{};
  return {version:ONBOARDING_VERSION,complete:general.onboardingVersion===ONBOARDING_VERSION,timezone:general.timezone||workspace.get('settings','canvas')?.timezone||detectedTimeZone};
}

export function completeOnboarding(workspace,{timezone,now=new Date()}={}){
  const selectedTimeZone=validateTimeZone(timezone||deviceTimeZone()),general=workspace.get('settings','general')||{},canvas=workspace.get('settings','canvas')||{};
  workspace.put('settings','canvas',{...canvas,timezone:selectedTimeZone});
  workspace.put('settings','general',{...general,timezone:selectedTimeZone,onboardingVersion:ONBOARDING_VERSION,onboardingCompletedAt:now.toISOString()});
  return getOnboardingState(workspace,selectedTimeZone);
}
