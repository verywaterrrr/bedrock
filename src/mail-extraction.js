import {validateCandidate} from './mail-content.js';
export const mailOutputSchema={
 type:'object',additionalProperties:false,required:['candidates'],
 properties:{candidates:{type:'array',items:{
  type:'object',additionalProperties:false,
  required:['title','start','end','location','evidence'],
  properties:{title:{type:'string'},start:{type:['string','null']},end:{type:['string','null']},location:{type:'string'},evidence:{type:'string'}}
 }}}
};
export async function extractMailCandidates(bridge,prompt,source){
 let failure;
 for(let attempt=0;attempt<2;attempt++){
  const repair=attempt?'\nYour previous response failed validation: '+failure.message+'\nCopy evidence verbatim from the email source. Return an empty candidates array when no exact supporting quote exists.':'';
  const result=await bridge.ask(prompt+repair,[],{outputSchema:mailOutputSchema});
  try{
   const parsed=JSON.parse(result.text.replace(/^```(?:json)?\s*/,'').replace(/\s*```$/,''));
   const candidates=Array.isArray(parsed)?parsed:parsed.candidates;
   if(!Array.isArray(candidates))throw Error('AI email extraction needs a candidate list');
   return candidates.map(c=>validateCandidate(c,source));
  }catch(error){failure=error;}
 }
 throw failure;
}
