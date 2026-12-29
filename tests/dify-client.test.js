import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {DifyClient} from '../src/dify-client.js';

async function withServer(handler, run) {
  const server = createServer(handler);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  try { await run(`http://127.0.0.1:${server.address().port}/v1`); }
  finally { await new Promise(resolve => server.close(resolve)); }
}

test('streams a Dify chat response with a stable user and resumes its conversation', async () => {
  const requests = [];
  await withServer(async (req, res) => {
    let data = ''; for await (const chunk of req) data += chunk;
    requests.push({url:req.url, authorization:req.headers.authorization, body:JSON.parse(data)});
    res.writeHead(200, {'content-type':'text/event-stream'});
    res.write('data: {"event":"message","conversation_id":"conv-1","answer":"你');
    res.write('好"}\r\n\r\n');
    res.end('data: {"event":"message_end","conversation_id":"conv-1"}\n\n');
  }, async baseURL => {
    const client = new DifyClient({baseURL, apiKey:'test-key', user:'user-1', allowInsecureLocalhost:true});
    const parts=[];
    const first=await client.chat({query:'Hello', onDelta:part=>parts.push(part)});
    assert.deepEqual(parts,['你好']);
    assert.equal(first.text,'你好');
    assert.equal(first.conversationId,'conv-1');
    await client.chat({query:'Again', conversationId:first.conversationId});
    assert.equal(requests[0].url,'/v1/chat-messages');
    assert.equal(requests[0].authorization,'Bearer test-key');
    assert.equal(requests[0].body.user,'user-1');
    assert.equal(requests[0].body.response_mode,'streaming');
    assert.equal(requests[1].body.conversation_id,'conv-1');
  });
});

test('rejects insecure non-local Dify URLs and never treats interrupted streams as complete', async () => {
  assert.throws(()=>new DifyClient({baseURL:'http://example.com/v1',apiKey:'x',user:'u'}),/HTTPS/);
  await withServer((req,res)=>{res.writeHead(200,{'content-type':'text/event-stream'});res.end('data: {"event":"message","answer":"partial"}\n\n');},async baseURL=>{
    const client=new DifyClient({baseURL,apiKey:'x',user:'u',allowInsecureLocalhost:true});
    await assert.rejects(client.chat({query:'hello'}),/ended before completion/);
  });
});

test('stop sends the same user identity to the remote streaming task',async()=>{
 let got;
 await withServer(async(req,res)=>{let body='';for await(const chunk of req)body+=chunk;got={url:req.url,body:JSON.parse(body)};res.writeHead(200,{'content-type':'application/json'});res.end('{"result":"success"}');},async baseURL=>{
  const client=new DifyClient({baseURL,apiKey:'test',user:'user-1',allowInsecureLocalhost:true});
  await client.stop('task-123');
  assert.equal(got.url,'/v1/chat-messages/task-123/stop');assert.deepEqual(got.body,{user:'user-1'});
 });
});
