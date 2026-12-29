const fs = require('node:fs/promises');
const path = require('node:path');
const {normalizeCanvasOrigin}=require('./canvas-origin.cjs');
// Credentials originate exclusively from Bedrock's dedicated Electron session.
async function refreshCanvasSession(canvasSession, data, origin='https://canvas.ust.hk') {
 try {
  origin=normalizeCanvasOrigin(origin);
  const response = await canvasSession.fetch(new URL('/api/v1/users/self/profile',origin), {
   credentials: 'include', headers: {Accept: 'application/json'}, redirect: 'manual',
   signal: AbortSignal.timeout(10000)
  });
  if (!response.ok) return false;
  const profile = JSON.parse((await response.text()).replace(/^\s*while\s*\(\s*1\s*\)\s*;/, ''));
  if (!profile.id) return false;
  const cookies = await canvasSession.cookies.get({url: origin+'/'});
  const cookie = cookies.filter(c => !c.expirationDate || c.expirationDate > Date.now()/1000)
   .map(c => c.name+'='+c.value).join('; ');
  if (!cookie) return false;
  await fs.mkdir(data, {recursive: true});
  const destination = path.join(data, 'canvas-credentials.json');
  const temporary = destination+'.refresh';
  await fs.writeFile(temporary, JSON.stringify({cookie, mode: 'session', base:origin, saved: new Date().toISOString()}), {mode: 0o600});
  await fs.chmod(temporary, 0o600);
  await fs.rename(temporary, destination);
  await canvasSession.cookies.flushStore();
  return true;
 } catch { return false; }
}
function watchCanvasSession(canvasSession, data, onConnected=()=>{}, getOrigin=async()=> 'https://canvas.ust.hk') {
 let pending, busy=false;
 const refresh = async () => {
  if (busy) return; busy=true;
  try { if (await refreshCanvasSession(canvasSession, data, await getOrigin())) onConnected(); }
  finally { busy=false; }
 };
 const changed = (_, cookie) => {
  const domain=String(cookie?.domain||'').replace(/^\./,'');if(!domain)return;
  Promise.resolve(getOrigin()).then(origin=>{const hostname=new URL(normalizeCanvasOrigin(origin)).hostname;if(hostname!==domain&&!hostname.endsWith('.'+domain)&&!domain.endsWith('.'+hostname))return;clearTimeout(pending);pending=setTimeout(refresh,700);}).catch(()=>{});
 };
 canvasSession.cookies.on('changed', changed);
 // Refresh before daily sync, including when the app stays open for days.
 const timer=setInterval(refresh, 5*60*1000);timer.unref();refresh();
 return () => {clearTimeout(pending);clearInterval(timer);canvasSession.cookies.removeListener('changed', changed);};
}
module.exports={refreshCanvasSession,watchCanvasSession};
