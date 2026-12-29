import {randomUUID} from 'node:crypto';

/** Request a short-lived gateway access token from the Electron main process. */
export function createGatewayBroker(channel=process,{timeoutMs=10000}={}){
  const pending=new Map();
  const onMessage=message=>{
    if(message?.type!=='bedrock:gateway-token-result'||typeof message.id!=='string')return;
    const request=pending.get(message.id);if(!request)return;
    pending.delete(message.id);clearTimeout(request.timer);
    if(typeof message.token==='string'&&message.token)request.resolve(message.token);
    else request.reject(Error(message.error||'Sign in to your Bedrock account'));
  };
  const onDisconnect=()=>{
    for(const request of pending.values()){clearTimeout(request.timer);request.reject(Error('Desktop account session disconnected'));}
    pending.clear();
  };
  channel.on?.('message',onMessage);channel.on?.('disconnect',onDisconnect);
  return {
    getAccessToken(){
      if(typeof channel.send!=='function')return Promise.reject(Error('Sign in to your Bedrock account in the desktop app'));
      const id=randomUUID();
      return new Promise((resolve,reject)=>{
        const timer=setTimeout(()=>{pending.delete(id);reject(Error('Desktop account session did not respond'));},timeoutMs);
        pending.set(id,{resolve,reject,timer});
        try{channel.send({type:'bedrock:gateway-token',id},error=>{if(error){const request=pending.get(id);if(!request)return;pending.delete(id);clearTimeout(timer);reject(Error('Desktop account session is unavailable'));}});}
        catch{pending.delete(id);clearTimeout(timer);reject(Error('Desktop account session is unavailable'));}
      });
    },
    close(){
      channel.removeListener?.('message',onMessage);channel.removeListener?.('disconnect',onDisconnect);onDisconnect();
    }
  };
}
