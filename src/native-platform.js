export function canvasLoginCommand(env=process.env){
 if(!env.BEDROCK_DESKTOP_EXEC)throw new Error('Open the Bedrock desktop app to sign in to Canvas');
 return {executable:env.BEDROCK_DESKTOP_EXEC,args:[...(env.BEDROCK_DESKTOP_ENTRY?[env.BEDROCK_DESKTOP_ENTRY]:[]),'--canvas-login']};
}
export function nativeOpenCommand(file,platform=process.platform){
 if(typeof file!=='string'||!file||file.includes('\0'))throw new Error('Invalid file path');
 if(platform==='darwin')return {executable:'/usr/bin/open',args:[file]};
 if(platform==='win32')return {executable:'explorer.exe',args:[file]};
 if(platform==='linux')return {executable:'xdg-open',args:[file]};
 throw new Error('Opening files is not supported on this platform');
}
