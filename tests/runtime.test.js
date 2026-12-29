import {test} from 'node:test';import assert from 'node:assert/strict';
let runtime;try{runtime=await import('../src/runtime.cjs');}catch{}
test('desktop accepts only the Bedrock service and uses configurable loopback URL',()=>{assert.equal(typeof runtime?.isBedrockService,'function');assert.equal(runtime.isBedrockService({service:'bedrock-for-all',protocolVersion:1}),true);assert.equal(runtime.isBedrockService({root:'/tmp'}),false);assert.equal(runtime.serviceURL({BEDROCK_PORT:'8766'}),'http://127.0.0.1:8766');assert.throws(()=>runtime.serviceURL({BEDROCK_PORT:'invalid'}));});
