export function weekStart(day,firstDay=1){const d=new Date(day+'T00:00:00Z');if(!Number.isInteger(firstDay)||firstDay<0||firstDay>6||!Number.isFinite(+d)||d.toISOString().slice(0,10)!==day)throw Error('Valid calendar date and week start required');d.setUTCDate(d.getUTCDate()-(d.getUTCDay()-firstDay+7)%7);return d.toISOString().slice(0,10);}

export function dedupeCalendarEvents(events){
 const normalize=value=>String(value||'').toLowerCase().replace(/[^a-z0-9]/g,'');
 const key=e=>[normalize(e.title),e.start,e.end||'',normalize(e.location)].join('|');
 const scheduled=new Set(events.filter(e=>e.sourceType!=='google'&&e.title&&e.start&&e.end).map(key));
 return events.filter(e=>e.sourceType!=='google'||!scheduled.has(key(e)));
}
