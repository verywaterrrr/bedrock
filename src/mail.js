import {mailCandidateKeys} from './mail-candidates.js';
import {extractMailCandidates} from './mail-extraction.js';
import {upsertSuggestion} from './calendar-suggestions.js';import {mailRows,mailText,validateCandidate,canvasDuplicate} from './mail-content.js';import {createHash} from 'node:crypto';
const allowed=new Set(['microsoft_outlook_email.get_profile','microsoft_outlook_email.search_messages','microsoft_outlook_email.fetch_message','gmail.search_emails','gmail.read_email','google_calendar.search_events','google_calendar.list_calendars']);
const hash=text=>createHash('sha256').update(text).digest('hex');
export class MailScanner{
 constructor(w,{bridge,providerClient}={}){this.w=w;this.providerClient=providerClient;this.bridge=bridge||{ask:async()=>{throw Error('Configure Dify before extracting email events');},stop:async()=>{},close(){}};this.busy=false;}
 async accounts(){return this.providerClient?this.providerClient.accounts():[];}
 async call(tool,args){if(!allowed.has(tool))throw Error('Mail connector operation is read-only');if(!this.providerClient)throw Error('Connect an email provider in the Bedrock desktop app');return this.providerClient.call(tool,args);}
 async scan({signal,progress=()=>{}}={}){
  if(this.busy)throw Error('Email scan already running');const settings=this.w.get('settings','mail')||{};if(!settings.accounts?.length)throw Error('Choose an email account in Settings first');this.busy=true;const interrupt=()=>this.bridge.stop().catch(()=>{});signal?.addEventListener('abort',interrupt,{once:true});const started=new Date().toISOString();this.w.put('mail','status',{status:'running',started});
  try{
   const identities=await this.accounts();let total=0,checked=0,skipped=0;const warnings=[];let pendingContinuation=false;
   for(const provider of settings.accounts){
    let email=identities.find(a=>a.id===provider)?.email;if(provider==='outlook'){const profile=await this.call('microsoft_outlook_email.get_profile',{});email=profile.email;if(settings.expectedEmail&&email!==settings.expectedEmail)throw Error('The connected Outlook account does not match the selected account.');}
    if(!email)throw Error('Cannot verify the selected email account');
    const cursorKey=provider+':'+email,continuation=this.w.get('mailContinuation',cursorKey),previous=this.w.get('mailCursor',cursorKey),since=continuation?.since||new Date(Date.parse(previous?.completed||started)-(previous?86400000:(settings.initialLookbackDays||14)*86400000)).toISOString().slice(0,10);
    const warningCount=warnings.length;let offset=continuation?.offset||0,token=continuation?.token||'',needsContinuation=false;for(let page=0;page<1;page++){
     const data=provider==='outlook'?await this.call('microsoft_outlook_email.search_messages',{query:'received>='+since,from_index:offset,size:20}):await this.call('gmail.search_emails',{query:'after:'+since+' -in:spam -in:trash',max_results:20,next_page_token:token});
     signal?.throwIfAborted();for(const row of mailRows(data)){signal?.throwIfAborted();
      const id=row.id||row.message_id;if(!id)continue;const msg=provider==='outlook'?await this.call('microsoft_outlook_email.fetch_message',{message_id:id}):await this.call('gmail.read_email',{message_id:id});
      const text=mailText(msg),key=provider+':'+email+':'+id,revision=hash(text);checked++;progress({checked,skipped,suggestions:total});
      if(this.w.get('mailProcessed',key)?.revision===revision){skipped++;continue;}
      if(/(verification code|security code|one-time password|reset.{0,20}password|password.{0,20}reset|sign-in code)/i.test(text)){this.w.put('mailProcessed',key,{revision,checked:started});skipped++;continue;}if(!/(deadline|due|register|registration|application|event|seminar|workshop|meeting|exam|quiz|tutorial|lecture|assignment|midterm|final|symposium|講座|截止|報名|期限|活動|\d{1,2}[/-]\d{1,2}|\d{1,2}月)/i.test(text)){this.w.put('mailProcessed',key,{revision,checked:started});skipped++;continue;}
      let candidates;try{candidates=await extractMailCandidates(this.bridge,'Extract academic deadlines, university events and clearly important scheduled events from this email. Return ONLY a JSON object with a candidates array of {title,start,end,location,evidence}. evidence must be an EXACT quote from the source. Dates must be YYYY-MM-DD or YYYY-MM-DDTHH:mm in '+(this.w.get('settings','canvas')?.timezone||'the local')+' time. Use the received timestamp for relative dates. Leave start null when ambiguous; do not invent a time. Return {"candidates":[]} for irrelevant mail. Do not use tools. Received: '+(msg.receivedDateTime||'unknown')+'\nEmail source:\n'+text,text);}catch(error){warnings.push({messageId:id,error:error.message});continue;}
      for(const c of mailCandidateKeys(key,candidates)){if(canvasDuplicate(this.w,c,text))continue;upsertSuggestion(this.w,{...c,sourceKey:c.sourceKey,accountEmail:email,provider,messageId:id,subject:msg.subject||'',source:msg.webLink||msg.web_link});total++;}
      this.w.put('mailProcessed',key,{revision,checked:started});this.w.put('mail','status',{status:'running',started,checked,skipped,suggestions:total});
     }
     if(provider==='outlook'){if(!data.has_more)break;if(!Number.isInteger(data.next_from_index)||data.next_from_index<=offset)throw Error('Invalid mail pagination cursor');offset=data.next_from_index;}
     else{token=data.next_page_token||data.nextPageToken;if(!token)break;}
     if(page===0){this.w.put('mailContinuation',cursorKey,{since,offset,token,unverified:!!continuation?.unverified||warnings.length>warningCount});needsContinuation=true;}
    }
    pendingContinuation||=needsContinuation;if(!needsContinuation){this.w.remove('mailContinuation',cursorKey);if(warnings.length===warningCount&&!continuation?.unverified)this.w.put('mailCursor',cursorKey,{completed:started});}
   }
   const needsContinuation=pendingContinuation;const result={status:needsContinuation?'partial':'succeeded',needsContinuation,completed:new Date().toISOString(),suggestions:total,checked,skipped,warnings};this.w.put('mail','status',result);return result;
  }catch(e){this.w.put('mail','status',{status:'failed',error:e.message,completed:new Date().toISOString()});throw e;}finally{signal?.removeEventListener('abort',interrupt);this.busy=false;}
 }
 close(){this.bridge.close?.();}
}
