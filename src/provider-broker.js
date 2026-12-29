import {randomUUID} from 'node:crypto';

/** Keep provider refresh credentials in Electron; return only short-lived API tokens to the local service. */
export function createProviderBroker(channel=process,{timeoutMs=10000}={}){
  const pending=new Map();
  const onMessage=message=>{
    if(message?.type!=='bedrock:provider-request-result'||typeof message.id!=='string')return;
    const request=pending.get(message.id);if(!request)return;
    pending.delete(message.id);clearTimeout(request.timer);
    if(message.error)request.reject(Error(message.error));else request.resolve(message.result);
  };
  const onDisconnect=()=>{for(const request of pending.values()){clearTimeout(request.timer);request.reject(Error('Desktop account session disconnected'));}pending.clear();};
  channel.on?.('message',onMessage);channel.on?.('disconnect',onDisconnect);
  function request(operation,provider=null){
    if(typeof channel.send!=='function')return Promise.reject(Error('Connect this account in the Bedrock desktop app'));
    if(provider!==null&&!['google','outlook'].includes(provider))return Promise.reject(Error('Unsupported account provider'));
    const id=randomUUID();return new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>{pending.delete(id);reject(Error('Desktop account session did not respond'));},operation==='connect'?Math.max(timeoutMs,190000):timeoutMs);
      pending.set(id,{resolve,reject,timer});
      try{channel.send({type:'bedrock:provider-request',id,operation,provider},error=>{if(!error)return;const item=pending.get(id);if(!item)return;pending.delete(id);clearTimeout(timer);reject(Error('Desktop account session is unavailable'));});}
      catch{pending.delete(id);clearTimeout(timer);reject(Error('Desktop account session is unavailable'));}
    });
  }
  return {
    getAccessToken(provider){return request('token',provider).then(value=>{if(typeof value!=='string'||!value)throw Error('Connect this account in the Bedrock desktop app');return value;});},
    status(){return request('status');},connect(provider){return request('connect',provider);},disconnect(provider){return request('disconnect',provider);},
    close(){channel.removeListener?.('message',onMessage);channel.removeListener?.('disconnect',onDisconnect);onDisconnect();}
  };
}
