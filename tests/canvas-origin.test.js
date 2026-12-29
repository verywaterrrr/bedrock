import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url),{normalizeCanvasOrigin}=require('../src/canvas-origin.cjs');

test('Canvas origin accepts custom HTTPS school hosts and normalizes the root slash',()=>{
  assert.equal(normalizeCanvasOrigin('https://canvas.example.edu/'),'https://canvas.example.edu');
  assert.equal(normalizeCanvasOrigin('https://canvas.ust.hk'),'https://canvas.ust.hk');
});

test('Canvas origin rejects insecure endpoints, credentials and arbitrary API paths',()=>{
  for(const value of ['http://canvas.example.edu','https://user:token@canvas.example.edu','https://canvas.example.edu/api/v1','https://canvas.example.edu/?token=private','javascript:alert(1)'])assert.throws(()=>normalizeCanvasOrigin(value),/Canvas URL/i);
});
