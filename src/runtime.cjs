function serviceURL(env=process.env){const port=Number(env.BEDROCK_PORT||19765);if(!Number.isInteger(port)||port<1||port>65535)throw Error('Invalid Bedrock port');return `http://127.0.0.1:${port}`;}
function isBedrockService(value){return value?.service==='bedrock-for-all'&&value.protocolVersion===1;}
function portablePaths({home=require('node:os').homedir(),platform=process.platform,env=process.env}={}){
 const path=require('node:path');
 const paths=platform==='win32'?path.win32:path.posix;
 const base=platform==='darwin'?paths.join(home,'Library','Application Support'):platform==='win32'?(env.APPDATA||paths.join(home,'AppData','Roaming')):(env.XDG_DATA_HOME||paths.join(home,'.local','share'));
 return {root:env.BEDROCK_ROOT||paths.join(home,'Documents','Bedrock Study Workspace'),data:env.BEDROCK_DATA||paths.join(base,'Bedrock Study')};
}
async function probeService(base){let response;try{response=await fetch(base+'/api/health',{signal:AbortSignal.timeout(5000)});}catch(e){if(e.name==='TimeoutError')throw Error('Bedrock service is not responding. Retry after it finishes starting.');return false;}let identity;try{identity=await response.json();}catch{}if(response.ok&&isBedrockService(identity))return true;throw Error('Another service is using the Bedrock port');}
module.exports={serviceURL,isBedrockService,probeService,portablePaths};
