import {test} from 'node:test';import assert from 'node:assert/strict';
let m;try{m=await import('../src/study-plan.js');}catch{}
test('study plan starts with five empty years and prevents conflicting edits',()=>{assert.equal(typeof m?.emptyStudyPlan,'function');const plan=m.emptyStudyPlan();assert.equal(plan.years.length,5);assert.deepEqual(plan.courses,[]);assert.deepEqual(plan.requirementGroups,[]);assert.equal(plan.gradeScale,null);assert.throws(()=>m.applyPlanChange(plan,{expectedVersion:99,action:'add',course:{}}),/changed/);const next=m.applyPlanChange(plan,{expectedVersion:0,action:'add',course:{code:'TEST1000',year:5,term:'Fall',credits:0}});assert.equal(next.courses.length,1);assert.equal(next.courses[0].year,5);assert.equal(next.version,1);assert.equal(m.planTotals(next).gpa,null);assert.equal(plan.courses.length,0);});

test('planner validates numeric fields, categories and restoration and counts GPA only with a configured scale',()=>{
 const p=m.emptyStudyPlan(),add=course=>m.applyPlanChange(p,{expectedVersion:0,action:'add',course:{code:'TEST',year:1,term:'Fall',...course}});
 for(const credits of [-1,'abc'])assert.throws(()=>add({credits}),/Credits/);
 assert.throws(()=>add({status:'unknown'}),/Status/);assert.throws(()=>add({groups:['missing']}),/requirement group/i);
 assert.throws(()=>m.applyPlanChange(p,{expectedVersion:0,action:'group',name:'Group',requiredCredits:'abc'}),/credits/i);
 assert.throws(()=>m.applyPlanChange(p,{expectedVersion:0,action:'gradeScale',scale:{}}),/grade/i);
 assert.throws(()=>m.applyPlanChange(p,{expectedVersion:0,action:'restore',course:{id:'bad'}}),/Course/);
 const courses=[{code:'TEST',credits:3,status:'completed',grade:'A'},{code:'NEXT',credits:4,status:'planned',grade:'A'},{code:'WAIVED',credits:2,status:'waived',grade:'A'}];
 assert.equal(m.planTotals({...p,courses}).gpa,null);const totals=m.planTotals({...p,courses,gradeScale:{A:4}});assert.equal(totals.credits,9);assert.equal(totals.gpa,4);assert.equal(totals.completedCredits,3);assert.equal(totals.gradedCredits,3);
});
