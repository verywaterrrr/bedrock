const fs = require('node:fs/promises');
const path = require('node:path');
const {randomUUID} = require('node:crypto');
const {validate} = require('./ai-provider.cjs');

function providerStore(data,storage) {
  const file=path.join(data,'ai-provider.bin');
  function checkStorage() {
    if(!storage.isEncryptionAvailable() || storage.getSelectedStorageBackend?.()==='basic_text')
      throw Error('Secure storage unavailable. Use environment variables instead.');
  }
  return {
    async load(){
      try {
        const bytes=await fs.readFile(file);
        checkStorage();
        return validate(JSON.parse(storage.decryptString(bytes)));
      } catch(error) {
        if(error.code!=='ENOENT') console.warn('Saved AI settings unavailable. Configure AI again.');
        return {provider:'off'};
      }
    },
    async save(value){
      const config=validate(value);
      if(config.provider==='gateway')throw Error('Configure the gateway at startup.');
      if(config.provider==='off')return fs.rm(file,{force:true});
      checkStorage();
      const temp=file+'.'+randomUUID();
      try {
        await fs.writeFile(temp,storage.encryptString(JSON.stringify(config)),{mode:0o600,flag:'wx'});
        await fs.rename(temp,file);
      } finally {await fs.rm(temp,{force:true});}
    }
  };
}
module.exports={providerStore};
