import {test} from 'node:test';
import assert from 'node:assert/strict';
import runtime from '../src/runtime.cjs';

test('new edition defaults to isolated workspace, application data and port',()=>{
  const defaults=runtime.portablePaths({home:'/home/tester',platform:'linux',env:{}});
  assert.equal(defaults.root,'/home/tester/Documents/Bedrock Study Workspace');
  assert.equal(defaults.data,'/home/tester/.local/share/Bedrock Study');
  assert.equal(runtime.serviceURL({}),'http://127.0.0.1:19765');
  assert.deepEqual(Object.keys(runtime).sort(),['isBedrockService','portablePaths','probeService','serviceURL']);
  assert.equal(runtime.isBedrockService({service:'bedrock',protocolVersion:1}),false);
  assert.equal(runtime.isBedrockService({service:'bedrock-for-all',protocolVersion:1}),true);
});

test('portable paths honor explicit workspace and application data overrides',()=>{
  const paths=runtime.portablePaths({home:'/home/tester',platform:'linux',env:{BEDROCK_ROOT:'/tmp/work',BEDROCK_DATA:'/tmp/data'}});
  assert.deepEqual(paths,{root:'/tmp/work',data:'/tmp/data'});
});
