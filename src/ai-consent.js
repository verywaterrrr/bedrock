export const AI_CONSENT_VERSION=1;

export function hasAIConsent(workspace){
  const consent=workspace.get('settings','aiConsent');
  return consent?.version===AI_CONSENT_VERSION&&typeof consent.acceptedAt==='string';
}

export function saveAIConsent(workspace,accepted,now=new Date()){
  if(typeof accepted!=='boolean')throw new Error('AI consent choice must be explicit');
  if(!accepted){workspace.remove('settings','aiConsent');return {accepted:false,version:AI_CONSENT_VERSION};}
  const record={version:AI_CONSENT_VERSION,acceptedAt:now.toISOString()};
  workspace.put('settings','aiConsent',record);
  return {accepted:true,...record};
}
