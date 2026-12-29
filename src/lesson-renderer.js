const LIMITS={title:120,slideTitle:180,explanation:6000,example:3000,recallQuestion:500,recallAnswer:1500};

function bounded(value,name,limit){
 if(typeof value!=='string'||!value.trim()||value.trim().length>limit)throw Error(`Lesson ${name} must contain 1 to ${limit} characters`);
 return value.trim();
}

function escapeHTML(value){return String(value).replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));}

export function lessonOutputSchema(numbers){
 if(!Array.isArray(numbers)||!numbers.length||numbers.length>100)throw Error('Select a presentation with 1 to 100 slides');
 return {type:'object',additionalProperties:false,required:['title','slides'],properties:{title:{type:'string'},slides:{type:'array',minItems:numbers.length,maxItems:numbers.length,items:{type:'object',additionalProperties:false,required:['number','title','explanation','example','recallQuestion','recallAnswer'],properties:{number:{type:'integer',enum:numbers},title:{type:'string'},explanation:{type:'string'},example:{type:'string'},recallQuestion:{type:'string'},recallAnswer:{type:'string'}}}}}};
}

export function chunkSlides(slides,{maxSlides=10,maxCharacters=30000,label='Slide'}={}){
 if(!Array.isArray(slides)||!slides.length||!Number.isInteger(maxSlides)||maxSlides<1||!Number.isInteger(maxCharacters)||maxCharacters<1000)throw Error('Invalid presentation slide batch');
 const batches=[];let batch=[],size=0;
 for(const slide of slides){
  const text=typeof slide.text==='string'?slide.text.trim():'';
  const content=`${label} ${slide.number}: ${text||'[No text could be extracted from this slide.]'}`;
  if(content.length>maxCharacters)throw Error(`Source slide ${slide.number} exceeds the per-request text limit`);
  if(batch.length&&(batch.length>=maxSlides||size+content.length+1>maxCharacters)){batches.push(batch);batch=[];size=0;}
  batch.push({...slide,text:content});size+=content.length+1;
 }
 if(batch.length)batches.push(batch);
 return batches;
}

export function parseLessonResponse(value,source,expectedNumbers){
 if(typeof value!=='string'||value.length>500_000)throw Error('Dify lesson response is empty or exceeds the size limit');
 let text=value.trim().replace(/^```(?:json)?\s*/i,'').replace(/\s*```$/,'');
 let payload;try{payload=JSON.parse(text);}catch{throw Error('Dify lesson response was not valid JSON');}
 if(!payload||typeof payload!=='object'||!Array.isArray(expectedNumbers)||!expectedNumbers.length)throw Error('Lesson response is missing its expected source slides');
 const title=bounded(payload.title,'title',LIMITS.title);
 if(!Array.isArray(payload.slides)||payload.slides.length!==expectedNumbers.length){const missing=expectedNumbers[payload?.slides?.length||0];throw Error(missing?`Lesson must include every source slide, including slide ${missing}`:'Lesson contains an unexpected number of slides');}
 const slides=payload.slides.map((slide,index)=>{
  const expected=expectedNumbers[index];
  if(!slide||slide.number!==expected)throw Error(`Lesson slide order does not match source slide ${expected}`);
  return {number:expected,title:bounded(slide.title,`slide ${expected} title`,LIMITS.slideTitle),explanation:bounded(slide.explanation,`slide ${expected} explanation`,LIMITS.explanation),example:bounded(slide.example,`slide ${expected} example`,LIMITS.example),recallQuestion:bounded(slide.recallQuestion,`slide ${expected} recall question`,LIMITS.recallQuestion),recallAnswer:bounded(slide.recallAnswer,`slide ${expected} recall answer`,LIMITS.recallAnswer)};
 });
 return {title,source,slides};
}

export function renderLesson(lesson,source,{unit='slide'}={}){
 const title=escapeHTML(lesson.title),citation=escapeHTML(source);
 const links=lesson.slides.map(slide=>`<a href="#slide-${slide.number}">${slide.number}</a>`).join('');
 const sections=lesson.slides.map(slide=>`<section id="slide-${slide.number}" data-slide="${slide.number}"><p class="eyebrow">${unit.toUpperCase()} ${slide.number}</p><h2>${escapeHTML(slide.title)}</h2><p>${escapeHTML(slide.explanation)}</p><div class="example"><strong>Worked example</strong><p>${escapeHTML(slide.example)}</p></div><details><summary>${escapeHTML(slide.recallQuestion)}</summary><p>${escapeHTML(slide.recallAnswer)}</p></details><p class="citation">Source: ${citation} · ${unit} ${slide.number}</p></section>`).join('\n');
 return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src 'none'; script-src 'none'; connect-src 'none'; form-action 'none'"><title>${title}</title><style>:root{color-scheme:dark;font:16px/1.65 system-ui,-apple-system,sans-serif;background:#151515;color:#e7e5e1}body{max-width:850px;margin:0 auto;padding:42px 22px}h1{font-size:clamp(30px,6vw,48px);line-height:1.12;letter-spacing:-.04em}h2{font-size:25px;letter-spacing:-.025em}.eyebrow,.citation{font-size:12px;color:#a9a59d;letter-spacing:.06em}.slide-nav{display:flex;flex-wrap:wrap;gap:8px;margin:28px 0 45px}.slide-nav a{color:#ddd;text-decoration:none;border:1px solid #555;border-radius:7px;padding:3px 9px}section{border-top:1px solid #444;padding:30px 0 42px;scroll-margin-top:24px}.example{background:#222;border-left:3px solid #b5a27c;padding:10px 18px;margin:24px 0}details{border:1px solid #494949;border-radius:8px;padding:12px 16px}summary{cursor:pointer;font-weight:600}details p{color:#cfcbc2}</style></head><body><header><p class="eyebrow">BEDROCK STUDY LESSON</p><h1>${title}</h1><p>Use the source links to review each source section. Recall questions reveal their answers when opened.</p></header><nav class="slide-nav" aria-label="Source sections">${links}</nav><main>${sections}</main></body></html>`;
}
