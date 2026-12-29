import path from 'node:path';
import {existsSync} from 'node:fs';
import {fileURLToPath} from 'node:url';

export function pythonRuntime({env=process.env,root=fileURLToPath(new URL('..',import.meta.url)),platform=process.platform,exists=existsSync}={}) {
 if(env.BEDROCK_PYTHON)return env.BEDROCK_PYTHON;
 const paths=platform==='win32'?path.win32:path.posix;
 const executable=platform==='win32'?['python.exe']:['bin','python3.11'];
 const bundled=env.BEDROCK_RESOURCES&&paths.join(env.BEDROCK_RESOURCES,'office-runtime','python',...executable);
 if(bundled&&exists(bundled))return bundled;
 const local=paths.join(root,'.venv',...(platform==='win32'?['Scripts','python.exe']:['bin','python']));
 return exists(local)?local:(platform==='win32'?'python':'python3');
}

export function externalAssetPath(filePath) {
 return filePath.replace(/([\\/])app\.asar([\\/])/g,'$1app.asar.unpacked$2');
}
