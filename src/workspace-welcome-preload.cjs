const {contextBridge,ipcRenderer}=require('electron');
contextBridge.exposeInMainWorld('bedrockWelcome',{choose:()=>ipcRenderer.invoke('workspace:initial-choose')});
