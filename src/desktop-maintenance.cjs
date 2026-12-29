async function withServicePaused({pause,resume,work}){
 const pauseResult=await pause();
 let result,operationError;
 try{result=await work();}catch(error){operationError=error;}
 try{await resume(pauseResult);}catch(error){if(operationError)throw new AggregateError([operationError,error],'Maintenance failed and the desktop service could not restart');throw error;}
 if(operationError)throw operationError;
 return result;
}
module.exports={withServicePaused};
