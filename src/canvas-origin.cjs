function normalizeCanvasOrigin(value){
 if(typeof value!=='string'||value.length>2048||/[\r\n\0]/.test(value))throw Error('Canvas URL must be an HTTPS origin');
 let url;try{url=new URL(value.trim());}catch{throw Error('Canvas URL must be an HTTPS origin');}
 if(url.protocol!=='https:'||!url.hostname||url.username||url.password||url.pathname!=='/'||url.search||url.hash)throw Error('Canvas URL must be an HTTPS origin without credentials, path, query or fragment');
 return url.origin;
}
module.exports={normalizeCanvasOrigin};
