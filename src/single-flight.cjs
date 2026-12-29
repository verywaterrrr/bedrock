module.exports=function createSingleFlight(operation){
 let pending;
 return (...args)=>{
  if(pending)return pending;
  const task=Promise.resolve().then(()=>operation(...args));
  const shared=task.finally(()=>{if(pending===shared)pending=null;});
  pending=shared;
  return shared;
 };
};
