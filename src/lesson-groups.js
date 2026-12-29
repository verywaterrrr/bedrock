export function chapterNumbers(value=''){
 const match=String(value).match(/(?:^|[^a-z])ch(?:apters?|s?\.?)[ _.-]*0*(\d{1,2})(?:\s*[-–]\s*0*(\d{1,2}))?/i);
 if(!match)return [];const first=Number(match[1]),last=Number(match[2]||first);if(last<first||last-first>15)return [first];return Array.from({length:last-first+1},(_,i)=>first+i);
}
export function lessonIdentity(item){
 const course=String(item.path?.match(/(?:^|\/)STUDIES\/([^/]+)/)?.[1]||item.course||'Personal').replace(/^STUDIES\//,'');
 const explicit=item.properties?.lesson||item.properties?.chapter;
 const lesson=typeof item.lesson==='string'?item.lesson:item.lesson?.source;
 const source=String(explicit||lesson||item.customLabel||item.path||item.name||'').split('/').pop();
 const chapter=item.properties?.chapter;const chapters=/^\d{1,2}$/.test(String(chapter??''))?[Number(chapter)]:chapterNumbers(source);
 let label=chapters.length?(chapters.length===1?'Chapter '+chapters[0]:'Chapters '+chapters[0]+'–'+chapters.at(-1)):'';
 if(!label){const m=source.match(/(?:^|[^a-z])(lecture|lec|lesson|week|tutorial)[ _.-]*0*(\d{1,2})/i);if(m)label=({lec:'Lecture',lecture:'Lecture',lesson:'Lesson',week:'Week',tutorial:'Tutorial'}[m[1].toLowerCase()])+' '+Number(m[2]);}
 if(!label&&explicit)label=String(explicit);if(!label&&lesson)label=source.replace(/^\d+-/,'').replace(/\.[^.]+$/,'').replace(/[-_]/g,' ');
 return {course,label:label||'Other materials',chapters};
}
export function annotateLesson(item,recordings=[]){const recording=recordings.find(r=>item.path?.startsWith(r.folder+'/'));return recording?{...item,lesson:recording.lesson,customLabel:recording.customLabel}:item;}
export function groupLessons(items){const courses=new Map();for(const item of items){const {course,label}=lessonIdentity(item);if(!courses.has(course))courses.set(course,new Map());const lessons=courses.get(course);if(!lessons.has(label))lessons.set(label,[]);lessons.get(label).push(item);}const compare=(a,b)=>a.localeCompare(b,undefined,{numeric:true});return [...courses].sort(([a],[b])=>compare(a,b)).map(([course,lessons])=>({course,count:[...lessons.values()].reduce((n,a)=>n+a.length,0),lessons:[...lessons].sort(([a],[b])=>a==='Other materials'?1:b==='Other materials'?-1:compare(a,b)).map(([label,items])=>({label,items}))}));}
