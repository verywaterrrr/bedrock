const fs=require('node:fs');
const path=require('node:path');

function identifier(value,label){
 if(typeof value!=='string'||value.length>512||/[\r\n\0]/.test(value))throw Error(label+' must be a plain client identifier');
 return value.trim();
}
function gateway(value){
 if(typeof value!=='string'||value.length>2048||/[\r\n\0]/.test(value))throw Error('Gateway URL must be a valid HTTPS URL');
 const trimmed=value.trim();if(!trimmed)return '';
 let url;try{url=new URL(trimmed);}catch{throw Error('Gateway URL must be a valid HTTPS URL');}
 if(url.protocol!=='https:')throw Error('Gateway URL must use HTTPS');
 if(url.username||url.password)throw Error('Gateway URL cannot contain credentials');
 if(url.search||url.hash)throw Error('Gateway URL cannot contain a query or fragment');
 return url.href.replace(/\/$/,'');
}
function loadReleaseConfig({filePath=path.join(__dirname,'..','release-config.json'),env=process.env}={}){
 let value={};
 try{value=JSON.parse(fs.readFileSync(filePath,'utf8'));}catch(error){if(error.code!=='ENOENT')throw Error('Release configuration file is invalid');}
 if(!value||typeof value!=='object'||Array.isArray(value))throw Error('Release configuration file is invalid');
 return {
  gatewayURL:gateway(env.BEDROCK_GATEWAY_URL??value.gatewayURL??''),
  googleClientId:identifier(env.BEDROCK_GOOGLE_CLIENT_ID??value.googleClientId??'','Google client ID'),
  outlookClientId:identifier(env.BEDROCK_OUTLOOK_CLIENT_ID??value.outlookClientId??'','Outlook client ID')
 };
}

module.exports={loadReleaseConfig};
