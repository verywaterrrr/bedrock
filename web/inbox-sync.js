import {latestSyncGroups} from '/vendor/inbox-sync.js';
import {lessonBoxesHTML} from './lesson-groups.js';
import {esc,hkt} from './dom.js';

export function inboxSyncHTML(items,sync,renderItems){
 if(!sync)return '';
 const groups=latestSyncGroups(items,sync),count=groups.reduce((n,g)=>n+g.count,0);
 const timestamp=sync.morningSynced||sync.started||sync.completed;
 return `<section class="inbox-sync" aria-labelledby="inboxSyncHeading"><div class="sync-section-heading"><h2 id="inboxSyncHeading">New in this sync</h2><span>${count} ${count===1?'file':'files'}${timestamp&&Number.isFinite(Date.parse(timestamp))?' · Since '+esc(hkt(timestamp))+' local time':''}</span></div>${groups.length?lessonBoxesHTML(groups,renderItems,'inbox-sync:'+(sync.id||sync.started)):`<p class="sync-empty">${sync.status==='running'?'New files will appear here as they download.':'No new unreviewed files since the morning sync.'}</p>`}</section>`;
}
