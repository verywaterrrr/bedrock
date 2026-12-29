import {test} from 'node:test';
import assert from 'node:assert/strict';
import {setTimeout as delay} from 'node:timers/promises';
import createSingleFlight from '../src/single-flight.cjs';

test('concurrent desktop startup requests share one in-flight service launch',async()=>{
  let launches=0;
  const start=createSingleFlight(async()=>{launches++;await delay(25);return 'ready';});
  const results=await Promise.all([start(),start(),start()]);
  assert.equal(launches,1);
  assert.deepEqual(results,['ready','ready','ready']);
});

test('a failed startup can be retried',async()=>{
  let launches=0;
  const start=createSingleFlight(async()=>{launches++;if(launches===1)throw Error('startup failed');return 'ready';});
  await assert.rejects(start(),/startup failed/);
  assert.equal(await start(),'ready');
  assert.equal(launches,2);
});
