import {existsSync} from 'node:fs';
import path from 'node:path';
export function externalTools(env=process.env,{platform=process.platform,exists=existsSync}={}){
 function findTool(name){for(const prefix of ['/opt/homebrew/bin/','/usr/local/bin/'])if(platform==='darwin'&&exists(prefix+name))return prefix+name;return name;}
 const bundled=env.BEDROCK_RESOURCES&&(platform==='win32'
  ?path.win32.join(env.BEDROCK_RESOURCES,'office-runtime','LibreOffice','program','soffice.exe')
  :path.join(env.BEDROCK_RESOURCES,'office-runtime','LibreOffice.app','Contents','MacOS','soffice'));
 const candidates=platform==='win32'
  ?[bundled,...[env.ProgramFiles,env['ProgramFiles(x86)']].filter(Boolean).map(root=>path.win32.join(root,'LibreOffice','program','soffice.exe'))].filter(Boolean)
  :[bundled,'/Applications/LibreOffice.app/Contents/MacOS/soffice'].filter(Boolean);
 return {soffice:env.BEDROCK_SOFFICE||candidates.find(candidate=>exists(candidate))||findTool('soffice'),pdftoppm:env.BEDROCK_PDFTOPPM||findTool('pdftoppm'),ffmpeg:env.BEDROCK_FFMPEG||findTool('ffmpeg'),whisper:env.BEDROCK_WHISPER||findTool('whisper-cli')};
}
