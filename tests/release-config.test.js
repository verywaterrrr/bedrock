import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,rm} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url),{loadReleaseConfig}=require('../src/release-config.cjs');

test('release configuration loads public build settings and permits explicit development overrides',async()=>{
  const dir=await mkdtemp(path.join(os.tmpdir(),'bedrock-release-config-'));
  try{
    const filePath=path.join(dir,'release-config.json');
    await writeFile(filePath,JSON.stringify({gatewayURL:'https://bedrock.example',googleClientId:'google-public-id',outlookClientId:''}));
    assert.deepEqual(loadReleaseConfig({filePath,env:{}}),{gatewayURL:'https://bedrock.example',googleClientId:'google-public-id',outlookClientId:''});
    assert.deepEqual(loadReleaseConfig({filePath,env:{BEDROCK_GATEWAY_URL:'https://dev.example',BEDROCK_OUTLOOK_CLIENT_ID:'outlook-public-id'}}),{gatewayURL:'https://dev.example',googleClientId:'google-public-id',outlookClientId:'outlook-public-id'});
  }finally{await rm(dir,{recursive:true,force:true});}
});

test('release configuration refuses credentials, insecure URLs and malformed files',async()=>{
  const dir=await mkdtemp(path.join(os.tmpdir(),'bedrock-release-config-'));
  try{
    const filePath=path.join(dir,'release-config.json');
    await writeFile(filePath,JSON.stringify({gatewayURL:'http://bedrock.example'}));
    assert.throws(()=>loadReleaseConfig({filePath,env:{}}),/HTTPS/i);
    await writeFile(filePath,JSON.stringify({gatewayURL:'https://user:secret@bedrock.example'}));
    assert.throws(()=>loadReleaseConfig({filePath,env:{}}),/credentials/i);
    await writeFile(filePath,'{');
    assert.throws(()=>loadReleaseConfig({filePath,env:{}}),/configuration file/i);
  }finally{await rm(dir,{recursive:true,force:true});}
});
