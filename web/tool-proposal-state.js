export function clearResolvedToolProposal(current,resolvedRequestId){
 return current?.requestId===resolvedRequestId?null:current;
}
