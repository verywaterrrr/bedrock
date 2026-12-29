const formatterCache=new Map();

export function validateTimeZone(value){
 if(typeof value!=='string'||!value.trim()||value.length>100)throw new Error('Enter a valid IANA time zone, such as Europe/London.');
 try{new Intl.DateTimeFormat('en',{timeZone:value});}catch{throw new Error('Enter a valid IANA time zone, such as Europe/London.');}
 return value;
}

function formatter(timeZone){
 validateTimeZone(timeZone);
 if(!formatterCache.has(timeZone))formatterCache.set(timeZone,new Intl.DateTimeFormat('en-CA',{timeZone,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'}));
 return formatterCache.get(timeZone);
}

export function zonedParts(value,timeZone){
 const parts=Object.fromEntries(formatter(timeZone).formatToParts(new Date(value)).map(part=>[part.type,part.value]));
 return {year:+parts.year,month:+parts.month,day:+parts.day,hour:+parts.hour,minute:+parts.minute,second:+parts.second};
}

export function localDateKey(value,timeZone){
 const p=zonedParts(value,timeZone);
 return `${String(p.year).padStart(4,'0')}-${String(p.month).padStart(2,'0')}-${String(p.day).padStart(2,'0')}`;
}

export function localDateTimeKey(value,timeZone){
 const p=zonedParts(value,timeZone);
 return `${String(p.year).padStart(4,'0')}-${String(p.month).padStart(2,'0')}-${String(p.day).padStart(2,'0')}T${String(p.hour).padStart(2,'0')}:${String(p.minute).padStart(2,'0')}`;
}

export function addLocalDays(day,amount){
 if(!/^\d{4}-\d{2}-\d{2}$/.test(day)||!Number.isInteger(amount))throw new Error('Invalid local date');
 const date=new Date(`${day}T00:00:00Z`);
 if(Number.isNaN(+date)||date.toISOString().slice(0,10)!==day)throw new Error('Invalid local date');
 date.setUTCDate(date.getUTCDate()+amount);
 return date.toISOString().slice(0,10);
}

function wallKey(parts){return `${String(parts.year).padStart(4,'0')}-${String(parts.month).padStart(2,'0')}-${String(parts.day).padStart(2,'0')}T${String(parts.hour).padStart(2,'0')}:${String(parts.minute).padStart(2,'0')}:${String(parts.second).padStart(2,'0')}`;}

function offsetAt(instant,timeZone){
 const parts=zonedParts(instant,timeZone);
 const wholeSecond=Math.floor(+instant/1000)*1000;
 return Date.UTC(parts.year,parts.month-1,parts.day,parts.hour,parts.minute,parts.second)-wholeSecond;
}

/** Resolve a local wall time. Ambiguous fall-back times choose the earlier instant;
 * nonexistent spring-forward times move forward to the first corresponding wall time. */
export function localDateTimeToInstant(value,timeZone){
 validateTimeZone(timeZone);
 const match=/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(value||'');
 if(!match)throw new Error('Enter a local date and time in YYYY-MM-DDTHH:mm format.');
 const [,ys,ms,ds,hs,mins,ss='00']=match;
 const wanted={year:+ys,month:+ms,day:+ds,hour:+hs,minute:+mins,second:+ss};
 const target=Date.UTC(wanted.year,wanted.month-1,wanted.day,wanted.hour,wanted.minute,wanted.second);
 if(!Number.isFinite(target)||new Date(target).getUTCFullYear()!==wanted.year||new Date(target).getUTCMonth()+1!==wanted.month||new Date(target).getUTCDate()!==wanted.day||wanted.hour>23||wanted.minute>59||wanted.second>59)throw new Error('Enter a valid local date and time.');
 const offsets=new Set();
 for(let hour=-48;hour<=48;hour+=6)offsets.add(offsetAt(target+hour*3600000,timeZone));
 const candidates=[...offsets].map(offset=>target-offset).sort((a,b)=>a-b);
 const exact=candidates.filter(candidate=>wallKey(zonedParts(candidate,timeZone))===wallKey(wanted));
 if(exact.length)return exact[0];
 const after=candidates.map(candidate=>({candidate,key:wallKey(zonedParts(candidate,timeZone))})).filter(item=>item.key>wallKey(wanted)).sort((a,b)=>a.key.localeCompare(b.key)||a.candidate-b.candidate);
 if(after.length)return after[0].candidate;
 throw new Error('Could not resolve this local time in the selected time zone.');
}

export function deviceTimeZone(){
 const candidate=Intl.DateTimeFormat().resolvedOptions().timeZone;
 try{return validateTimeZone(candidate);}catch{return 'UTC';}
}
