import {test} from 'node:test';
import assert from 'node:assert/strict';
let createMailProviderClient;
try { ({createMailProviderClient}=await import('../src/mail-providers.js')); } catch {}
function providerClient(options){assert.equal(typeof createMailProviderClient,'function','mail provider adapter must exist');return createMailProviderClient(options);}

test('mail provider REST adapter is available',()=>{
  assert.equal(typeof createMailProviderClient,'function');
});

test('Gmail searches page by page and decodes a read-only message',async()=>{
  const requests=[];
  const client=providerClient({getAccessToken:async provider=>provider==='google'?'google-token':null,fetchImpl:async(url,options)=>{
    requests.push({url:new URL(url),options});
    if(url.includes('/profile'))return Response.json({emailAddress:'student@example.edu'});
    if(url.includes('/messages?'))return Response.json({messages:[{id:'m1'}],nextPageToken:'page-2'});
    return Response.json({id:'m1',internalDate:'1794240000000',payload:{headers:[{name:'Subject',value:'Workshop'}],mimeType:'text/plain',body:{data:Buffer.from('Room 2 at 4pm').toString('base64url')}}});
  }});
  const accounts=await client.accounts();
  assert.deepEqual(accounts,[{id:'gmail',name:'Gmail',email:'student@example.edu',available:true}]);
  const page=await client.call('gmail.search_emails',{query:'after:2026-11-01 -in:spam -in:trash',max_results:20});
  assert.deepEqual(page.messages,[{id:'m1'}]);assert.equal(page.next_page_token,'page-2');
  const message=await client.call('gmail.read_email',{message_id:'m1'});
  assert.equal(message.subject,'Workshop');assert.equal(message.body.content,'Room 2 at 4pm');assert.equal(message.id,'m1');
  assert.equal(requests.every(x=>x.options.headers.Authorization==='Bearer google-token'),true);
  assert.equal(requests[1].url.searchParams.get('q'),'after:2026-11-01 -in:spam -in:trash');
});

test('Outlook search uses bounded pages and advances by returned rows',async()=>{
  let request;
  const client=providerClient({getAccessToken:async provider=>provider==='outlook'?'ms-token':null,fetchImpl:async(url,options)=>{
    request={url:new URL(url),options};
    return Response.json({value:[{id:'a',subject:'Exam',bodyPreview:'Room 3'}],'@odata.nextLink':'https://graph.microsoft.com/v1.0/me/messages?$skip=20'});
  }});
  const page=await client.call('microsoft_outlook_email.search_messages',{query:'received>=2026-11-01',from_index:20,size:20});
  assert.equal(page.results[0].id,'a');assert.equal(page.has_more,true);assert.equal(page.next_from_index,21);
  assert.equal(request.url.searchParams.get('$skip'),'20');assert.equal(request.url.searchParams.get('$top'),'20');
  assert.equal(request.options.headers.Authorization,'Bearer ms-token');
});

test('Google Calendar REST adapter returns the connector response shape',async()=>{
  const client=providerClient({getAccessToken:async provider=>provider==='google'?'google-token':null,fetchImpl:async url=>{
    if(url.includes('calendarList'))return Response.json({items:[{id:'primary',primary:true,summary:'Main'}],nextPageToken:'next-calendar'});
    return Response.json({items:[{id:'event-1',summary:'Exam',start:{date:'2026-11-12'},htmlLink:'https://calendar.google.com/event'}],nextPageToken:'next-event'});
  }});
  const calendars=await client.call('google_calendar.list_calendars',{max_results:250});
  assert.equal(calendars.calendars[0].id,'primary');assert.equal(calendars.next_page_token,'next-calendar');
  const events=await client.call('google_calendar.search_events',{calendar_id:'primary',time_min:'2026-11-01T00:00:00+08:00',time_max:'2026-12-01T00:00:00Z',max_results:250,timezone_str:'Asia/Hong_Kong'});
  assert.equal(events.events[0].htmlLink,'https://calendar.google.com/event');assert.equal(events.next_page_token,'next-event');
});

test('REST adapter refuses unknown connector operations and unconfigured accounts',async()=>{
  const client=providerClient({getAccessToken:async()=>null,fetchImpl:async()=>{throw Error('must not fetch');}});
  assert.deepEqual(await client.accounts(),[]);
  await assert.rejects(client.call('google_calendar.delete_event',{}),/read-only|unsupported/i);
  await assert.rejects(client.call('gmail.search_emails',{query:'after:2026-11-01'}),/connect Gmail/i);
});
