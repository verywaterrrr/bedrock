function gatewayProxyEnvironment(proxy,env=process.env){
 if(env.HTTPS_PROXY||env.https_proxy)return {NODE_USE_ENV_PROXY:'1'};
 const first=String(proxy||'').split(';')[0].trim(),match=/^PROXY\s+([^\s;/:]+|\[[0-9a-f:]+\]):(\d{1,5})$/i.exec(first);
 if(!match||Number(match[2])<1||Number(match[2])>65535)return {};
 const exclusions=[env.NO_PROXY||env.no_proxy||'','localhost','127.0.0.1','::1'].filter(Boolean).join(',');
 return {NODE_USE_ENV_PROXY:'1',HTTPS_PROXY:`http://${match[1]}:${match[2]}`,NO_PROXY:exclusions};
}
module.exports={gatewayProxyEnvironment};
