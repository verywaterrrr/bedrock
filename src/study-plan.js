const id=()=>globalThis.crypto.randomUUID();
export function emptyStudyPlan(){return {version:0,years:Array.from({length:5},(_,i)=>({year:i+1,terms:['Fall','Winter','Spring','Summer']})),courses:[],requirementGroups:[],gradeScale:null};}
function credits(value,label='Credits'){
 if(value===''||value==null)return null;
 const number=Number(value);if(!Number.isFinite(number)||number<0)throw Error(label+' must be zero or a positive number');return number;
}
function courseRecord(plan,c){
 if(!c||typeof c.code!=='string'||!c.code.trim()||!Number.isInteger(Number(c.year))||c.year<1||c.year>5||!plan.years[0].terms.includes(c.term))throw Error('Course code, year and term required');
 const status=c.status||'planned';if(!['planned','enrolled','completed','waived'].includes(status))throw Error('Status must be planned, enrolled, completed or waived');
 const groups=c.groups||[];if(!Array.isArray(groups)||groups.some(g=>!plan.requirementGroups.some(x=>x.id===g)))throw Error('Choose existing requirement groups');
 return {...c,id:c.id||id(),code:c.code.trim(),year:Number(c.year),credits:credits(c.credits),status,groups:[...new Set(groups)]};
}
export function applyPlanChange(plan,change){
 if(change.expectedVersion!==plan.version){const e=Error('Study plan changed. Reload the latest plan before saving. Your form is still open.');e.status=409;throw e;}
 const next=structuredClone(plan);
 if(['add','edit','restore'].includes(change.action)){
  const record=courseRecord(next,change.course),index=next.courses.findIndex(x=>x.id===record.id);
  if(change.action==='edit'){if(index<0)throw Error('Course not found');next.courses[index]=record;}
  else{if(index>=0)throw Error('Course already exists');next.courses.push(record);}
 }else if(change.action==='remove')next.courses=next.courses.filter(c=>c.id!==change.id);
 else if(change.action==='group'){
  if(typeof change.name!=='string'||!change.name.trim())throw Error('Requirement group name required');
  if(next.requirementGroups.some(g=>g.name.toLowerCase()===change.name.trim().toLowerCase()))throw Error('Requirement group already exists');
  next.requirementGroups.push({id:id(),name:change.name.trim(),requiredCredits:credits(change.requiredCredits,'Required credits')});
 }else if(change.action==='gradeScale'){
  const scale=change.scale;
  if(!scale||Array.isArray(scale)||typeof scale!=='object'||!Object.keys(scale).length||Object.entries(scale).some(([k,v])=>!k.trim()||typeof v!=='number'||!Number.isFinite(v)||v<0))throw Error('Valid grade points required');
  next.gradeScale=scale;
 }else throw Error('Unknown planner change');
 next.version++;return next;
}
export function planTotals(plan,courses=plan.courses){
 let total=0,completedCredits=0,gradedCredits=0,points=0;
 for(const c of courses){const credit=Number(c.credits)||0;if(!Number.isFinite(credit)||credit<0)continue;total+=credit;if(c.status==='completed')completedCredits+=credit;
  const point=plan.gradeScale?.[c.grade];if(typeof point==='number'&&Number.isFinite(point)&&c.status==='completed'&&credit>0){gradedCredits+=credit;points+=credit*point;}}
 return {credits:total,completedCredits,gradedCredits,gpa:gradedCredits?points/gradedCredits:null};
}
