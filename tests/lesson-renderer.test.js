import {test} from 'node:test';
import assert from 'node:assert/strict';
import {chunkSlides,parseLessonResponse,renderLesson} from '../src/lesson-renderer.js';

const slides=[
 {number:1,text:'A demand curve shows quantity demanded at different prices.'},
 {number:2,text:'A price change moves along the curve; income can shift the curve.'}
];
const response=JSON.stringify({title:'Demand and supply',slides:[
 {number:1,title:'Reading a demand curve',explanation:'The curve relates price to quantity demanded.',example:'If price falls, quantity demanded rises, other factors held constant.',recallQuestion:'What does a movement along the curve represent?',recallAnswer:'A change in the good’s own price.'},
 {number:2,title:'Movement and shifts',explanation:'A change in own price moves along the curve. A change in income can shift demand.',example:'A higher income can increase demand at every price.',recallQuestion:'Name one cause of a demand shift.',recallAnswer:'A change in income.'}
]});

test('teaching output requires one complete, ordered result for every source slide',()=>{
 const lesson=parseLessonResponse(response,'ECON2103/Ch4.pptx',slides.map(s=>s.number));
 assert.equal(lesson.title,'Demand and supply');
 assert.deepEqual(lesson.slides.map(s=>s.number),[1,2]);
 assert.throws(()=>parseLessonResponse(JSON.stringify({title:'Short',slides:[JSON.parse(response).slides[0]]}),'x.pptx',[1,2]),/slide 2/i);
});

test('teaching output rejects invalid ordering, duplicate slides and oversized fields',()=>{
 const parsed=JSON.parse(response);
 assert.throws(()=>parseLessonResponse(JSON.stringify({...parsed,slides:[...parsed.slides].reverse()}),'x.pptx',[1,2]),/slide order/i);
 assert.throws(()=>parseLessonResponse(JSON.stringify({...parsed,slides:[parsed.slides[0],parsed.slides[0]]}),'x.pptx',[1,2]),/slide 2/i);
 assert.throws(()=>parseLessonResponse(JSON.stringify({...parsed,title:'x'.repeat(300)}),'x.pptx',[1,2]),/title/i);
});

test('long decks split into bounded ordered source batches without dropping slides',()=>{
 const source=Array.from({length:12},(_,i)=>({number:i+1,text:'x'.repeat(300)}));
 const batches=chunkSlides(source,{maxSlides:5,maxCharacters:1000});
 assert.deepEqual(batches.map(batch=>batch.length),[3,3,3,3]);
 assert.deepEqual(batches.flat().map(slide=>slide.number),source.map(slide=>slide.number));
 assert.ok(batches.every(batch=>batch.reduce((n,slide)=>n+slide.text.length+1,0)<=1000));
 assert.throws(()=>chunkSlides([{number:1,text:'x'.repeat(1200)}],{maxCharacters:1000}),/slide 1.*limit/i);
});

test('local renderer escapes model text and creates offline source-linked recall without model HTML',()=>{
 const lesson=parseLessonResponse(response,'ECON2103/Ch4.pptx',slides.map(s=>s.number));
 const html=renderLesson(lesson,'ECON2103/Ch4.pptx');
 assert.match(html,/data-slide="1"/);
 assert.match(html,/data-slide="2"/);
 assert.match(html,/<details><summary>What does a movement along the curve represent\?<\/summary>/);
 assert.match(html,/ECON2103\/Ch4\.pptx · slide 2/);
 assert.doesNotMatch(html,/<script|<img|onerror=/i);
 const hostile=parseLessonResponse(JSON.stringify({...JSON.parse(response),slides:[{...JSON.parse(response).slides[0],explanation:'<img src=x onerror=alert(1)>'},JSON.parse(response).slides[1]]}),'x.pptx',[1,2]);
 assert.match(renderLesson(hostile,'x.pptx'),/&lt;img src=x onerror=alert\(1\)&gt;/);
});
