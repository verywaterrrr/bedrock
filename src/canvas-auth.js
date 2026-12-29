export function canvasHeaders({token,cookie}={}){return {Accept:'application/json',...(cookie?{Cookie:cookie}:token?{Authorization:'Bearer '+token}:{})};}
export function parseCanvasJSON(text){if(/^\s*</.test(text))throw Error('Sign in to Canvas in Bedrock again.');return JSON.parse(text.replace(/^\s*while\s*\(\s*1\s*\)\s*;/,''));}
