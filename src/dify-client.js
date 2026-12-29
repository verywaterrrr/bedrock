/** A server-side Dify chat client. Keep app keys out of distributed clients. */
export class DifyClient {
  constructor({baseURL, apiKey, user, allowInsecureLocalhost = false}) {
    const url = new URL(baseURL);
    const local = ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname);
    if (url.protocol !== 'https:' && !(allowInsecureLocalhost && local && url.protocol === 'http:')) {
      throw new Error('Dify requires HTTPS');
    }
    if (url.username || url.password || url.search || url.hash) throw new Error('Invalid Dify base URL');
    if (typeof apiKey !== 'string' || !apiKey || typeof user !== 'string' || !user) throw new Error('Dify API key and user are required');
    this.baseURL = url.href.replace(/\/$/, '');
    this.apiKey = apiKey;
    this.user = user;
  }

  async stop(taskId) {
    if (typeof taskId !== 'string' || !taskId || taskId.length > 200) throw new Error('Invalid Dify task ID');
    const response = await fetch(this.baseURL + '/chat-messages/' + encodeURIComponent(taskId) + '/stop', {
      method:'POST', redirect:'error', signal:AbortSignal.timeout(5000),
      headers:{'content-type':'application/json', authorization:'Bearer ' + this.apiKey},
      body:JSON.stringify({user:this.user})
    });
    if (!response.ok) throw new Error(`Dify stop request failed (HTTP ${response.status})`);
  }

  async chat({query, conversationId, onDelta = () => {}, onTask = () => {}, signal}) {
    if (typeof query !== 'string' || !query.trim()) throw new Error('A message is required');
    const body = {inputs: {}, query, response_mode:'streaming', user:this.user};
    if (conversationId) body.conversation_id = conversationId;
    const response = await fetch(this.baseURL + '/chat-messages', {
      method:'POST', redirect:'error', signal,
      headers:{'content-type':'application/json', authorization:'Bearer ' + this.apiKey},
      body:JSON.stringify(body)
    });
    if (!response.ok) throw new Error(`Dify request failed (HTTP ${response.status})`);
    if (!response.body || !response.headers.get('content-type')?.toLowerCase().includes('text/event-stream')) throw new Error('Dify returned an invalid stream');
    let buffer = '', text = '', conversation = conversationId || '', completed = false;
    const decoder = new TextDecoder();
    const consume = block => {
      const data = block.split(/\r?\n/).filter(line => line.startsWith('data:')).map(line => line.slice(5).trimStart()).join('\n');
      if (!data) return;
      let event; try { event = JSON.parse(data); } catch { throw new Error('Dify returned invalid streaming data'); }
      if (event.conversation_id) conversation = event.conversation_id;
      if (typeof event.task_id === 'string') onTask(event.task_id);
      if (event.event === 'error') throw new Error('Dify stream reported an error');
      if (event.event === 'message' || event.event === 'agent_message') {
        if (typeof event.answer === 'string') { text += event.answer; onDelta(event.answer); }
      }
      if (event.event === 'message_end') completed = true;
    };
    for await (const chunk of response.body) {
      buffer += decoder.decode(chunk, {stream:true});
      if (buffer.length > 2_000_000) throw new Error('Dify stream event is too large');
      let match;
      while ((match = /\r?\n\r?\n/.exec(buffer))) {
        consume(buffer.slice(0, match.index));
        buffer = buffer.slice(match.index + match[0].length);
      }
    }
    buffer += decoder.decode();
    if (buffer.trim()) consume(buffer);
    if (!completed) throw new Error('Dify stream ended before completion');
    return {text, conversationId:conversation};
  }
}
