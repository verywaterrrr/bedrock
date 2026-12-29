/** HTTPS client for the Bedrock account gateway. It never receives the Dify app key. */
export class GatewayClient {
  constructor({baseURL,getAccessToken,workspaceId,fetchImpl=fetch}={}) {
    const url=new URL(baseURL);
    if(url.protocol!=='https:'||url.username||url.password||url.search||url.hash)throw Error('Bedrock gateway requires a valid HTTPS URL');
    if(typeof getAccessToken!=='function')throw Error('Bedrock gateway authentication is unavailable');
    this.baseURL=url.href.replace(/\/$/,'').replace(/\/v1$/,'')+'/v1';this.getAccessToken=getAccessToken;this.workspaceId=workspaceId;this.fetch=fetchImpl;
  }
  requireWorkspace(){if(typeof this.workspaceId!=='string'||!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(this.workspaceId))throw Error('Bedrock workspace identity is unavailable');}
  async token(){
    const token=await this.getAccessToken();
    if(typeof token!=='string'||!token)throw Error('Sign in to your Bedrock account');
    return token;
  }
  async ready(){
    const response=await this.fetch(this.baseURL+'/ai/status',{method:'GET',redirect:'error',signal:AbortSignal.timeout(10000),headers:{authorization:'Bearer '+await this.token()}});
    if(!response.ok)throw Error(response.status===401?'Your Bedrock session expired. Sign in again.':'AI service status is unavailable');
    const status=await response.json();
    return status.configured===true;
  }
  async stop(taskId){
    if(typeof taskId!=='string'||!taskId||taskId.length>200)throw Error('Invalid Dify task ID');
    this.requireWorkspace();
    const response=await this.fetch(this.baseURL+'/chat-messages/'+encodeURIComponent(taskId)+'/stop',{method:'POST',redirect:'error',signal:AbortSignal.timeout(10000),headers:{'content-type':'application/json',authorization:'Bearer '+await this.token()},body:JSON.stringify({workspace_id:this.workspaceId})});
    if(!response.ok)throw Error(response.status===401?'Your Bedrock session expired. Sign in again.':'AI cancellation request failed');
  }
  async chat({query,conversationId,onDelta=()=>{},onTask=()=>{},signal}={}){
    if(typeof query!=='string'||!query.trim())throw Error('A message is required');
    this.requireWorkspace();
    const signals=[AbortSignal.timeout(10*60*1000)];if(signal)signals.push(signal);
    const accessToken=await this.token(),requestBody=remoteConversationId=>{
      const body={query,response_mode:'streaming',workspace_id:this.workspaceId};
      if(typeof remoteConversationId==='string'&&remoteConversationId)body.conversation_id=remoteConversationId;
      return JSON.stringify(body);
    },send=remoteConversationId=>this.fetch(this.baseURL+'/chat-messages',{method:'POST',redirect:'error',signal:AbortSignal.any(signals),headers:{'content-type':'application/json',authorization:'Bearer '+accessToken},body:requestBody(remoteConversationId)});
    let response=await send(conversationId);
    // A restored workspace or fresh gateway may no longer know the locally saved Dify ID.
    // The gateway rejects unknown IDs before proxying, so retry once as a new conversation.
    if(response.status===404&&typeof conversationId==='string'&&conversationId)response=await send(undefined);
    if(!response.ok)throw Error(response.status===401?'Your Bedrock session expired. Sign in again.':response.status===429?'AI usage limit reached':'AI service request failed');
    if(!response.body||!response.headers.get('content-type')?.toLowerCase().includes('text/event-stream'))throw Error('AI service returned an invalid stream');
    let buffer='',text='',conversation=conversationId||'',completed=false;
    const decoder=new TextDecoder();
    const consume=block=>{
      const data=block.split(/\r?\n/).filter(line=>line.startsWith('data:')).map(line=>line.slice(5).trimStart()).join('\n');
      if(!data)return;
      let event;try{event=JSON.parse(data);}catch{throw Error('AI service returned invalid streaming data');}
      if(event.conversation_id)conversation=event.conversation_id;
      if(typeof event.task_id==='string')onTask(event.task_id);
      if(event.event==='error')throw Error('AI service reported an error');
      if(event.event==='message'||event.event==='agent_message')if(typeof event.answer==='string'){text+=event.answer;onDelta(event.answer);}
      if(event.event==='message_end')completed=true;
    };
    for await(const chunk of response.body){
      buffer+=decoder.decode(chunk,{stream:true});
      if(buffer.length>2_000_000)throw Error('AI stream event is too large');
      let match;while((match=/\r?\n\r?\n/.exec(buffer))){consume(buffer.slice(0,match.index));buffer=buffer.slice(match.index+match[0].length);}
    }
    buffer+=decoder.decode();if(buffer.trim())consume(buffer);
    if(!completed)throw Error('AI stream ended before completion');
    return {text,conversationId:conversation};
  }
}
