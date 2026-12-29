const GOOGLE='https://gmail.googleapis.com/gmail/v1/users/me';
const CALENDAR='https://www.googleapis.com/calendar/v3';
const GRAPH='https://graph.microsoft.com/v1.0';
const OPERATIONS=new Set([
  'gmail.search_emails','gmail.read_email',
  'microsoft_outlook_email.get_profile','microsoft_outlook_email.search_messages','microsoft_outlook_email.fetch_message',
  'google_calendar.list_calendars','google_calendar.search_events'
]);
const clamp=(value,min,max,fallback)=>Number.isInteger(value)?Math.max(min,Math.min(max,value)):fallback;

function gmailBody(payload){
  const parts=[];
  const visit=part=>{
    if(part?.body?.data)parts.push({mime:part.mimeType||'',data:part.body.data});
    for(const child of part?.parts||[])visit(child);
  };
  visit(payload);
  const selected=parts.find(x=>x.mime==='text/plain')||parts.find(x=>x.mime==='text/html');
  if(!selected)return '';
  try{return Buffer.from(selected.data,'base64url').toString('utf8');}catch{return '';}
}
function header(payload,name){return (payload?.headers||[]).find(h=>h.name?.toLowerCase()===name.toLowerCase())?.value||'';}

export function createMailProviderClient({getAccessToken,fetchImpl=fetch,timeoutMs=15000}={}){
  if(typeof getAccessToken!=='function'||typeof fetchImpl!=='function')throw Error('Mail provider client requires an access-token source and fetch');
  async function request(provider,url,{params,method='GET'}={}){
    const endpoint=new URL(url);
    const allowedHost=provider==='outlook'?'graph.microsoft.com':provider==='google'&&['gmail.googleapis.com','www.googleapis.com'].includes(endpoint.hostname);
    if(!allowedHost)throw Error('Mail provider endpoint is not allowed');
    const token=await getAccessToken(provider);
    if(typeof token!=='string'||!token)throw Error(provider==='outlook'?'Connect Outlook before scanning email':'Connect Gmail before scanning email');
    for(const [key,value] of Object.entries(params||{}))if(value!==undefined&&value!==null)endpoint.searchParams.set(key,String(value));
    let response;
    try{response=await fetchImpl(endpoint.href,{method,redirect:'error',signal:AbortSignal.timeout(timeoutMs),headers:{Accept:'application/json',Authorization:'Bearer '+token}});}
    catch{throw Error('Could not reach the connected email or calendar provider');}
    let data={};try{data=await response.json();}catch{}
    if(!response.ok){if(response.status===401)throw Error('The connected account session expired. Connect it again.');throw Error(data.error?.message||data.error_description||'Email or calendar provider request failed');}
    return data;
  }
  async function googleProfile(){const profile=await request('google',GOOGLE+'/profile');return profile.emailAddress?{id:'gmail',name:'Gmail',email:profile.emailAddress,available:true}:null;}
  async function outlookProfile(){const profile=await request('outlook',GRAPH+'/me',{params:{$select:'id,mail,userPrincipalName'}});const email=profile.mail||profile.userPrincipalName;return email?{id:'outlook',name:'Outlook',email,available:true}:null;}
  return {
    async accounts(){
      const accounts=[];
      if(await getAccessToken('google').catch(()=>null)){const result=await googleProfile();if(result)accounts.push(result);}
      if(await getAccessToken('outlook').catch(()=>null)){const result=await outlookProfile();if(result)accounts.push(result);}
      return accounts;
    },
    async call(operation,args={}){
      if(!OPERATIONS.has(operation))throw Error('Unsupported or read-only connector operation');
      if(operation==='gmail.search_emails'){
        const data=await request('google',GOOGLE+'/messages',{params:{q:args.query,maxResults:clamp(args.max_results,1,100,20),pageToken:args.next_page_token}});
        return {messages:data.messages||[],next_page_token:data.nextPageToken||null};
      }
      if(operation==='gmail.read_email'){
        const id=args.message_id;
        if(typeof id!=='string'||!id||id.length>512)throw Error('Invalid Gmail message ID');
        const data=await request('google',GOOGLE+'/messages/'+encodeURIComponent(id),{params:{format:'full'}});
        const date=Number(data.internalDate);
        return {id:data.id,subject:header(data.payload,'subject'),receivedDateTime:Number.isFinite(date)?new Date(date).toISOString():'',body:{content:gmailBody(data.payload)||data.snippet||''},webLink:'https://mail.google.com/mail/u/0/#all/'+encodeURIComponent(data.id)};
      }
      if(operation==='microsoft_outlook_email.get_profile')return outlookProfile();
      if(operation==='microsoft_outlook_email.search_messages'){
        const match=typeof args.query==='string'&&args.query.match(/^received>=(\d{4}-\d{2}-\d{2})$/);
        if(!match)throw Error('Invalid Outlook search range');
        const offset=clamp(args.from_index,0,100000,0),size=clamp(args.size,1,50,20);
        const data=await request('outlook',GRAPH+'/me/messages',{params:{$filter:`receivedDateTime ge ${match[1]}T00:00:00Z`,$top:size,$skip:offset,$select:'id,subject,receivedDateTime,body,bodyPreview,webLink'}});
        const results=data.value||[];
        return {results,has_more:!!data['@odata.nextLink'],next_from_index:offset+results.length};
      }
      if(operation==='microsoft_outlook_email.fetch_message'){
        const id=args.message_id;
        if(typeof id!=='string'||!id||id.length>1024)throw Error('Invalid Outlook message ID');
        return request('outlook',GRAPH+'/me/messages/'+encodeURIComponent(id),{params:{$select:'id,subject,receivedDateTime,body,bodyPreview,webLink'}});
      }
      if(operation==='google_calendar.list_calendars'){
        const data=await request('google',CALENDAR+'/users/me/calendarList',{params:{maxResults:clamp(args.max_results,1,250,100),pageToken:args.next_page_token}});
        return {calendars:data.items||[],next_page_token:data.nextPageToken||null};
      }
      const calendarId=args.calendar_id==='primary'?'primary':args.calendar_id;
      if(typeof calendarId!=='string'||!calendarId||calendarId.length>1024)throw Error('Invalid Google Calendar ID');
      if(typeof args.time_min!=='string'||!Number.isFinite(Date.parse(args.time_min))||typeof args.time_max!=='string'||!Number.isFinite(Date.parse(args.time_max)))throw Error('Invalid Google Calendar range');
      const data=await request('google',CALENDAR+'/calendars/'+encodeURIComponent(calendarId)+'/events',{params:{timeMin:args.time_min,timeMax:args.time_max,maxResults:clamp(args.max_results,1,250,100),timeZone:args.timezone_str||'UTC',pageToken:args.next_page_token,orderBy:'startTime',singleEvents:true}});
      return {events:data.items||[],next_page_token:data.nextPageToken||null};
    }
  };
}
