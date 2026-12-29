const {app,BrowserWindow,Menu,session,ipcMain,WebContentsView,screen,safeStorage,shell,dialog,net}=require('electron');const {spawn,fork}=require('node:child_process');const path=require('node:path');const {randomUUID}=require('node:crypto');const {withServicePaused}=require('./desktop-maintenance.cjs');
const {serviceURL,isBedrockService,probeService}=require('./runtime.cjs');const {createPortalBrowser,isTrustedSender}=require('./desktop-browser.cjs');const windows=new Map();const authRequests=new Map();
const createSingleFlight=require('./single-flight.cjs');
app.setPath('userData',process.env.BEDROCK_DESKTOP_DATA||require('./runtime.cjs').portablePaths().data);
const releaseConfig=require('./release-config.cjs').loadReleaseConfig({filePath:path.join(app.getAppPath(),'release-config.json')});const gatewayURL=releaseConfig.gatewayURL;const gatewaySession=require('./gateway-session.cjs').createGatewaySession({safeStorage,filePath:path.join(app.getPath('userData'),'gateway-session.bin'),fetchImpl:(url,options)=>net.fetch(url,options)});const providerAuth=require('./provider-auth.cjs').createProviderAuth({safeStorage,dataDir:app.getPath('userData'),clientIds:{google:releaseConfig.googleClientId,outlook:releaseConfig.outlookClientId},gatewayURL,getGatewayAccessToken:()=>gatewaySession.getAccessToken(gatewayURL),openExternal:url=>shell.openExternal(url)});
let window,child,loginWindow,workspaceRoot;const base=serviceURL();const locked=app.requestSingleInstanceLock();if(!locked)app.quit();else{
const store=require('./ai-storage.cjs').providerStore(app.getPath('userData'),safeStorage);
const externalAI=!!(gatewayURL||process.env.BEDROCK_AI_PROVIDER||process.env.BEDROCK_DIFY_KEY);
ipcMain.handle('ai:check',async(event,input)=>{
 senderContext(event);
 if(externalAI)throw Error('AI is managed by startup settings.');
 const {checkProvider}=await import('./check-provider.js');
 return checkProvider(input);
});
ipcMain.handle('ai:configure',async(event,input)=>{
 senderContext(event);
 if(externalAI)throw Error('AI is managed by startup settings.');
 const config=require('./ai-provider.cjs').validate(input);
 await runDesktopMaintenance(()=>store.save(config));
 return true;
});
const workspaceSelection=require('./workspace-selection.cjs');
async function workspacePicker(owner){
 const options={title:'Choose your Bedrock workspace',message:'Choose an empty folder or create a new folder for your Bedrock study workspace.',defaultPath:require('./runtime.cjs').portablePaths({env:{}}).root,properties:['openDirectory','createDirectory']};
 const result=owner?await dialog.showOpenDialog(owner,options):await dialog.showOpenDialog(options);
 return result.canceled?null:result.filePaths[0];
}
async function initialWorkspacePicker(){
 const welcome=new BrowserWindow({width:740,height:760,minWidth:580,minHeight:580,title:'Welcome to Bedrock',backgroundColor:'#171717',webPreferences:{preload:path.join(app.getAppPath(),'src/workspace-welcome-preload.cjs'),contextIsolation:true,nodeIntegration:false,sandbox:true}});
 welcome.webContents.setWindowOpenHandler(()=>({action:'deny'}));
 return new Promise((resolve,reject)=>{let done=false;const finish=(error,value)=>{if(done)return;done=true;ipcMain.removeHandler('workspace:initial-choose');if(!welcome.isDestroyed())welcome.close();error?reject(error):resolve(value);};
 ipcMain.handle('workspace:initial-choose',async event=>{if(event.sender!==welcome.webContents||event.senderFrame!==event.sender.mainFrame)throw Error('Untrusted request');const selected=await workspacePicker(welcome);if(!selected)return {cancelled:true};if(!await workspaceSelection.usable(selected,app.getPath('userData')))throw Error('Choose an accessible folder inside the drive and outside Bedrock application data.');finish(null,selected);return {selected:true};});
 welcome.once('closed',()=>finish(null,null));welcome.loadFile(path.join(app.getAppPath(),'web/workspace-welcome.html')).catch(error=>finish(error));});
}
const service=createSingleFlight(async()=>{
 if(child&&child.exitCode===null){await probeService(base);return;}
 if(await probeService(base))return;
 const data=app.getPath('userData');
 await require('node:fs/promises').mkdir(data,{recursive:true});
 const preferred=workspaceRoot||process.env.BEDROCK_ROOT;
 const root=await workspaceSelection.usable(preferred,data)?preferred:await workspaceSelection.chooseWorkspace(data,()=>initialWorkspacePicker());
 if(!await workspaceSelection.usable(root,data))throw Error('Choose an accessible workspace folder inside the drive.');
 workspaceRoot=root;
 const node=process.env.BEDROCK_NODE||process.execPath;
 let proxyEnv={};if(gatewayURL){try{const proxy=await session.defaultSession.resolveProxy(gatewayURL);proxyEnv=require('./gateway-proxy.cjs').gatewayProxyEnvironment(proxy,process.env);}catch(error){console.warn('Unable to read system proxy settings:',error.message);}}
 const saved=externalAI?{}:await store.load();
 const aiEnv=externalAI?{}:{BEDROCK_AI_PROVIDER:saved.provider,BEDROCK_AI_MODEL:saved.model||'',BEDROCK_AI_URL:saved.url||'',BEDROCK_AI_KEY:saved.key||'',BEDROCK_DIFY_KEY:saved.provider==='dify'?saved.key:'',BEDROCK_DIFY_URL:saved.url||''};
 child=fork(path.join(app.getAppPath(),'src/server.js'),[],{execPath:node,windowsHide:true,stdio:['ignore','ignore','ignore','ipc'],env:{...process.env,...proxyEnv,...aiEnv,BEDROCK_AI_EDITABLE:externalAI?"0":"1",ELECTRON_RUN_AS_NODE:process.env.BEDROCK_NODE?'':'1',BEDROCK_DESKTOP_EXEC:process.execPath,BEDROCK_RESOURCES:app.isPackaged?process.resourcesPath:'',BEDROCK_DESKTOP_ENTRY:app.isPackaged?'':app.getAppPath(),BEDROCK_DATA:app.getPath('userData'),BEDROCK_ROOT:root,BEDROCK_GATEWAY_URL:gatewayURL,BEDROCK_PORT:new URL(base).port}});
 const reply=(message)=>{try{if(child?.connected)child.send(message);}catch{}};
 child.on('message',async message=>{
  if(typeof message?.id!=='string')return;
  if(message.type==='bedrock:gateway-token'){
   try{if(!gatewayURL)throw Error('Bedrock account service is not configured');const token=await gatewaySession.getAccessToken(gatewayURL);reply({type:'bedrock:gateway-token-result',id:message.id,token});}
   catch(error){reply({type:'bedrock:gateway-token-result',id:message.id,error:error.message});}
   return;
  }
  if(message.type!=='bedrock:provider-request')return;
  try{
   let result;
   if(message.operation==='token')result=await providerAuth.getAccessToken(message.provider);
   else if(message.operation==='status')result=await providerAuth.status();
   else if(message.operation==='connect')result=await providerAuth.connect(message.provider);
   else if(message.operation==='disconnect')result=await providerAuth.disconnect(message.provider);
   else throw Error('Unsupported account action');
   reply({type:'bedrock:provider-request-result',id:message.id,result});
  }catch(error){reply({type:'bedrock:provider-request-result',id:message.id,error:error.message});}
 });
 const running=child;running.once('exit',()=>{if(child===running)child=null;});
 child.on('error',error=>console.error('Bedrock service process:',error.message));
 child.unref();child.channel?.unref();
 for(let i=0;i<100;i++){try{const response=await fetch(base+'/api/health');if(response.ok&&isBedrockService(await response.json()))return;}catch{}await new Promise(r=>setTimeout(r,200));}
 throw new Error('Bedrock service did not start');
});
async function notifyCanvasConnected(retry=false){try{await fetch(base+'/api/canvas-connected',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({retry})});}catch{}}
async function canvasBase(){await service();const response=await fetch(base+'/api/bootstrap');if(!response.ok)throw new Error('Could not load Canvas settings');const config=await response.json();return require('./canvas-origin.cjs').normalizeCanvasOrigin(config.canvas?.base||'');}
async function canvasLogin(){await service();const origin=await canvasBase(),canvasSession=session.fromPartition('persist:bedrock-canvas');if(!loginWindow&&await require('./canvas-session.cjs').refreshCanvasSession(canvasSession,app.getPath('userData'),origin)){await notifyCanvasConnected(true);return;}if(loginWindow){loginWindow.show();return;}let verified=false,checking=false,debounce;
const check=async()=>{if(verified||checking)return;checking=true;try{const response=await canvasSession.fetch(new URL('/api/v1/users/self/profile',origin),{credentials:'include',headers:{Accept:'application/json'},redirect:'manual'});if(!response.ok)return;const text=await response.text();const profile=JSON.parse(text.replace(/^\s*while\s*\(\s*1\s*\)\s*;/,''));if(!profile.id)return;const cookies=await canvasSession.cookies.get({url:origin+'/'});const cookie=cookies.filter(c=>!c.expirationDate||c.expirationDate>Date.now()/1000).map(c=>c.name+'='+c.value).join('; ');if(!cookie)return;const fs=require('node:fs/promises');const data=app.getPath('userData');await fs.mkdir(data,{recursive:true});const dest=path.join(data,'canvas-credentials.json');await fs.writeFile(dest,JSON.stringify({cookie,mode:'session',base:origin,saved:new Date().toISOString()}),{mode:0o600});await fs.chmod(dest,0o600);await canvasSession.cookies.flushStore();verified=true;loginWindow?.close();await notifyCanvasConnected(true);await show();window.webContents.send('bedrock:canvas-connected');}catch{}finally{checking=false;}};
loginWindow=new BrowserWindow({width:1050,height:800,title:'Bedrock · Canvas sign-in',webPreferences:{partition:'persist:bedrock-canvas',contextIsolation:true,nodeIntegration:false,sandbox:true}});loginWindow.webContents.setWindowOpenHandler(()=>({action:'deny'}));loginWindow.webContents.on('will-navigate',(e,url)=>{if(!url.startsWith('https://'))e.preventDefault();});loginWindow.webContents.on('did-finish-load',check);const changed=()=>{clearTimeout(debounce);debounce=setTimeout(check,700);};canvasSession.cookies.on('changed',changed);loginWindow.on('closed',()=>{if(!verified)fetch(base+'/api/canvas-login-dismissed',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'}).catch(()=>{});loginWindow=null;clearTimeout(debounce);canvasSession.cookies.removeListener('changed',changed);});await loginWindow.loadURL(origin+'/');}
async function show(page,position){
 await service();if(!page&&window&&!window.isDestroyed()){window.show();window.focus();return window;}
 const target=new BrowserWindow({width:1400,height:900,minWidth:850,minHeight:620,title:page?'Bedrock · '+page.label:'Bedrock',backgroundColor:'#191919',webPreferences:{preload:path.join(app.getAppPath(),'src/preload.cjs'),contextIsolation:true,nodeIntegration:false,sandbox:true}});
 if(!window)window=target;
 const browser=createPortalBrowser({window:target,WebContentsView,onPopup:url=>show({kind:'portal',id:url,label:new URL(url).hostname,url}).catch(e=>require('electron').dialog.showErrorBox('Bedrock',e.message))});windows.set(target.webContents.id,{window:target,browser});
 if(position&&Number.isFinite(position.x)&&Number.isFinite(position.y)){const area=screen.getDisplayNearestPoint(position).workArea;target.setPosition(Math.round(Math.max(area.x,Math.min(area.x+area.width-850,position.x-100))),Math.round(Math.max(area.y,Math.min(area.y+area.height-150,position.y-30))));}
 target.webContents.setWindowOpenHandler(()=>({action:'deny'}));target.webContents.on('will-navigate',(event,url)=>{if(!isTrustedSender(url,base))event.preventDefault();});
 const url=new URL(base);if(page){url.searchParams.set('window',require('node:crypto').randomUUID());url.searchParams.set('page',JSON.stringify(page));}await target.loadURL(url.href);
 const contentsId=target.webContents.id;target.on('closed',()=>{windows.delete(contentsId);try{browser.close();}catch{}if(window===target)window=[...windows.values()].at(-1)?.window||null;});
 return target;
}
function senderContext(event){const context=windows.get(event.sender.id);if(!context||event.senderFrame!==event.sender.mainFrame||!isTrustedSender(event.senderFrame?.url,base))throw Error('Untrusted workspace request');return context;}
async function stopServiceForMaintenance(){
 if(!child||child.exitCode!==null){if(await probeService(base))throw Error('Bedrock is running outside this desktop session. Close that service and restart Bedrock before continuing.');return false;}
 const running=child;
 await new Promise((resolve,reject)=>{let settled=false;const finish=(error)=>{if(settled)return;settled=true;clearTimeout(timer);running.removeListener('exit',onExit);running.removeListener('error',onError);error?reject(error):resolve();};const onExit=()=>finish();const onError=error=>finish(error);const timer=setTimeout(()=>finish(Error('Bedrock did not finish pausing safely. No backup or restore was performed.')),30000);running.once('exit',onExit);running.once('error',onError);if(running.connected)running.send({type:'bedrock:shutdown'},error=>{if(error)finish(error);});else if(!running.kill('SIGTERM')&&running.exitCode!==null)finish();});
 return true;
}
async function runDesktopMaintenance(work){const contexts=[...windows.values()];for(const context of contexts)if(!context.window.isDestroyed())context.window.setEnabled(false);try{return await withServicePaused({pause:stopServiceForMaintenance,resume:async wasRunning=>{if(wasRunning)await service();},work});}finally{for(const context of contexts)if(!context.window.isDestroyed())context.window.setEnabled(true);}}
ipcMain.handle('ai:status',async event=>{senderContext(event);return {gatewayConfigured:!!gatewayURL,...await gatewaySession.status()};});
ipcMain.handle('ai:login',async(event,args)=>{senderContext(event);if(!gatewayURL)throw Error('Bedrock account service has not been configured');if(typeof args?.email!=='string'||args.email.length>254||typeof args?.password!=='string'||args.password.length<12||args.password.length>128)throw Error('Enter a valid email and a password of 12 to 128 characters');return gatewaySession.login({baseURL:gatewayURL,email:args.email,password:args.password});});
ipcMain.handle('ai:register',async(event,args)=>{senderContext(event);if(!gatewayURL)throw Error('Bedrock account service has not been configured');if(typeof args?.email!=='string'||args.email.length>254||typeof args?.password!=='string'||args.password.length<12||args.password.length>128)throw Error('Enter a valid email and a password of 12 to 128 characters');return gatewaySession.register({baseURL:gatewayURL,email:args.email,password:args.password});});
ipcMain.handle('ai:logout',async event=>{senderContext(event);if(!gatewayURL)throw Error('Bedrock account service has not been configured');await gatewaySession.logout(gatewayURL);return {signedIn:false};});
ipcMain.handle('ai:delete-account',async(event,args)=>{senderContext(event);if(!gatewayURL)throw Error('Bedrock account service has not been configured');if(typeof args?.password!=='string'||args.password.length<12||args.password.length>128)throw Error('Enter your current password');return gatewaySession.deleteAccount({baseURL:gatewayURL,password:args.password});});
ipcMain.handle('workspace:choose-folder',async event=>{
 const {window:owner}=senderContext(event),selected=await workspacePicker(owner);
 if(!selected)return {cancelled:true};
 if(!await workspaceSelection.usable(selected,app.getPath('userData')))throw Error('Choose an accessible study folder inside the drive and outside Bedrock application data.');
 return runDesktopMaintenance(async()=>{
  workspaceRoot=await workspaceSelection.chooseWorkspace(app.getPath('userData'),()=>selected,{replace:true});
  return {workspaceDir:workspaceRoot};
 });
});
ipcMain.handle('workspace:backup',async event=>{const context=senderContext(event);if(!workspaceRoot)throw Error('The workspace location is not available');const selected=await dialog.showOpenDialog(context.window,{title:'Choose where to save a Bedrock backup',properties:['openDirectory','createDirectory']});if(selected.canceled)return {cancelled:true};const name='Bedrock Backup '+new Date().toISOString().replace(/[:.]/g,'-')+'-'+randomUUID().slice(0,8),backupDir=path.join(selected.filePaths[0],name);return runDesktopMaintenance(async()=>{const {createPortableBackup}=await import('./portable-backup.js');return createPortableBackup({dataDir:app.getPath('userData'),workspaceDir:workspaceRoot,backupDir});});});
ipcMain.handle('workspace:import-legacy',async event=>{const context=senderContext(event);if(!workspaceRoot)throw Error('The workspace location is not available');const oldData=await dialog.showOpenDialog(context.window,{title:'Choose the previous Bedrock application data folder',message:'Select the folder containing bedrock.sqlite. Close the previous Bedrock app before continuing.',properties:['openDirectory']});if(oldData.canceled)return {cancelled:true};const oldWorkspace=await dialog.showOpenDialog(context.window,{title:'Choose the previous Bedrock workspace folder',message:'Select the folder containing the study files you want to copy.',properties:['openDirectory']});if(oldWorkspace.canceled)return {cancelled:true};const destinationParent=await dialog.showOpenDialog(context.window,{title:'Choose where to create the imported workspace',properties:['openDirectory','createDirectory']});if(destinationParent.canceled)return {cancelled:true};const workspaceDir=path.join(destinationParent.filePaths[0],'Bedrock Restored Workspace '+new Date().toISOString().replace(/[:.]/g,'-')+'-'+randomUUID().slice(0,8));const confirmation=await dialog.showMessageBox(context.window,{type:'warning',buttons:['Cancel','Import previous data'],defaultId:0,cancelId:0,message:'Import data from the previous Bedrock app?',detail:`Bedrock copies the selected study files, recoverable Trash, calendar and selected workspace preferences into a new folder:\n${workspaceDir}\n\nThe previous app and its files remain unchanged. AI conversations, account sessions, provider sign-ins, consent and active background jobs are not transferred. Canvas, email and calendar sync stay disabled until you reconnect and review settings. Close the previous app before importing.`});if(confirmation.response!==1)return {cancelled:true};return runDesktopMaintenance(async()=>{const {importLegacyBedrock}=await import('./legacy-import.js');const result=await importLegacyBedrock({legacyDataDir:oldData.filePaths[0],legacyWorkspaceDir:oldWorkspace.filePaths[0],currentDataDir:app.getPath('userData'),currentWorkspaceDir:workspaceRoot,workspaceDir});workspaceRoot=result.workspaceDir;process.env.BEDROCK_ROOT=result.workspaceDir;return result;});});
ipcMain.handle('workspace:restore',async event=>{const context=senderContext(event);if(!workspaceRoot)throw Error('The workspace location is not available');const backup=await dialog.showOpenDialog(context.window,{title:'Choose a Bedrock backup folder',properties:['openDirectory']});if(backup.canceled)return {cancelled:true};const parent=await dialog.showOpenDialog(context.window,{title:'Choose where to create the restored workspace',message:'Bedrock creates a new folder here and leaves your current workspace untouched.',properties:['openDirectory','createDirectory']});if(parent.canceled)return {cancelled:true};const workspaceDir=path.join(parent.filePaths[0],'Bedrock Restored Workspace '+new Date().toISOString().replace(/[:.]/g,'-')+'-'+randomUUID().slice(0,8));const confirmation=await dialog.showMessageBox(context.window,{type:'warning',buttons:['Cancel','Restore backup'],defaultId:0,cancelId:0,message:'Restore this Bedrock backup?',detail:`This replaces local Bedrock records and recoverable Trash with the selected backup and creates a new workspace at:\n${workspaceDir}\n\nYour current workspace folder and device sign-in credentials remain. The saved remote Dify conversation pointer is cleared. Pending background jobs from the backup will be cancelled for review.`});if(confirmation.response!==1)return {cancelled:true};return runDesktopMaintenance(async()=>{const {restorePortableBackupIntoCurrentData}=await import('./portable-backup.js');return restorePortableBackupIntoCurrentData({backupDir:backup.filePaths[0],currentDataDir:app.getPath('userData'),currentWorkspaceDir:workspaceRoot,workspaceDir});});});
ipcMain.handle('window:detach',async(event,args)=>{senderContext(event);const {normalizePage}=await import('../web/workspace-pages.js');const page=normalizePage(args?.page);const created=await show(page,args?.position);return {opened:true,windowId:created.id};});
ipcMain.handle('window:new',async event=>{senderContext(event);const created=await show({kind:'view',view:'files',label:'Files'});return {opened:true,windowId:created.id};});
for(const channel of ['open','navigate','bounds','hide','authenticate','close-tab'])ipcMain.handle('portal:'+channel,async(event,args)=>{
 const context=senderContext(event),browser=context.browser;
 if(channel==='authenticate'){const pending=authRequests.get(args?.requestId);if(!pending||pending.windowId!==context.window.id)throw Error('Sign-in request expired');authRequests.delete(args.requestId);clearTimeout(pending.timer);if(!args.username&&!args.password)pending.callback();else pending.callback(String(args.username||''),String(args.password||''));return;}
 if(channel==='open'){let link;if(typeof args==='object'){const {normalizePage}=await import('../web/workspace-pages.js');const page=normalizePage(args);if(page.kind!=='portal')throw Error('Website page required');const host=new URL(page.url).hostname;link={...page,portal:host==='canvas.ust.hk'?'canvas':host==='webwork.math.ust.hk'?'webwork':host==='course.cse.ust.hk'?'comp1023':'web'};}else if(args==='webwork')link={id:'webwork',portal:'webwork',url:'https://webwork.math.ust.hk/webwork2'};else{const response=await fetch(base+'/api/portal-links');const data=await response.json();link=data.courses?.find(c=>c.id===args);}if(!link)throw Error('Course website not found');return browser.open(link);}
 if(channel==='close-tab')return browser.closeTab(args);
 if(channel==='navigate'&&!['back','forward','reload'].includes(args))throw Error('Invalid navigation');return browser[channel](args);
});
app.on('login',(event,wc,details,authInfo,callback)=>{const context=[...windows.values()].find(c=>c.browser.owns(wc));if(!context||authInfo.isProxy)return;event.preventDefault();const requestId=require('node:crypto').randomUUID();const timer=setTimeout(()=>{authRequests.delete(requestId);callback();},180000);authRequests.set(requestId,{callback,timer,windowId:context.window.id});context.window.webContents.send('portal:auth-required',{requestId,host:authInfo.host,realm:authInfo.realm});});
app.whenReady().then(async()=>{try{const {recoverInterruptedPortableRestore}=await import('./portable-backup.js');await recoverInterruptedPortableRestore({currentDataDir:app.getPath('userData')});}catch(error){dialog.showErrorBox('Bedrock could not recover a backup restore',error.message);app.quit();return;}if(process.platform==='darwin')app.dock.setIcon(path.join(app.getAppPath(),'assets/bedrock.iconset/icon_512x512@2x.png')); require('./canvas-session.cjs').watchCanvasSession(session.fromPartition('persist:bedrock-canvas'),app.getPath('userData'),()=>notifyCanvasConnected(),()=>canvasBase());Menu.setApplicationMenu(Menu.buildFromTemplate([{label:'Bedrock',submenu:[{role:'about'},{label:'Canvas sign-in',click:()=>canvasLogin()},{type:'separator'},{role:'hide'},{role:'hideOthers'},{role:'unhide'},{type:'separator'},{role:'quit'}]},{label:'Edit',submenu:[{role:'undo'},{role:'redo'},{type:'separator'},{role:'cut'},{role:'copy'},{role:'paste'},{role:'selectAll'}]},{label:'View',submenu:[{role:'reload'},{role:'toggleDevTools'},{role:'resetZoom'},{role:'zoomIn'},{role:'zoomOut'},{role:'togglefullscreen'}]},{label:'Window',submenu:[{label:'New window',accelerator:'CmdOrCtrl+N',click:()=>show({kind:'view',view:'files',label:'Files'})},{role:'minimize'},{role:'zoom'},{role:'front'}]}]));(process.argv.includes('--canvas-login')?canvasLogin():show()).catch(error=>{if(require('./workspace-selection.cjs').isWorkspaceSelectionCancelled(error))app.quit();else dialog.showErrorBox('Bedrock',error.message);});});app.on('activate',()=>show());app.on('second-instance',(event,args)=>args.includes('--canvas-login')?canvasLogin():show());app.on('window-all-closed',()=>{if(process.platform!=='darwin'&&!workspaceRoot)return; if(process.platform!=='darwin'&&windows.size===0)app.quit();});
}
app.on('before-quit',()=>{gatewaySession.dispose().catch(()=>{});providerAuth.close();if(child&&child.exitCode===null)child.kill();});
