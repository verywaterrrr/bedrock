export function shouldShowWelcome(state,{dismissed=false}={}){
  return !dismissed&&!state?.complete;
}

export function welcomeServiceMessage(status){
  return status==='configured'
    ?'The AI service is configured. Review the current AI data-sharing policy before sending any request; consent is separate and can be revoked in Workspace settings.'
    :'The AI service is not connected yet. You can use your local workspace and connect AI later. AI requests remain blocked until a service is configured and you accept the separate data-sharing policy.';
}
