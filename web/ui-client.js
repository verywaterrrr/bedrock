const key='bedrock-ui-client:'+(new URLSearchParams(location.search).get('window')||'main');
export const uiClientId=sessionStorage.getItem(key)||crypto.randomUUID();
sessionStorage.setItem(key,uiClientId);
