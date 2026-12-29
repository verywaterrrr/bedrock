import {deviceTimeZone,localDateKey} from './zoned-time.js';
import {externalTools} from './external-tools.js';
import {execFile} from 'node:child_process';import {promisify} from 'node:util';
import fs from 'node:fs/promises';import path from 'node:path';import {randomUUID} from 'node:crypto';
const run=promisify(execFile);
async function fixWebmDuration(file){const temp=file+'.remux.webm';try{await run(externalTools().ffmpeg,['-nostdin','-y','-i',file,'-c','copy',temp],{timeout:120000});if((await fs.stat(temp)).size>0)await fs.rename(temp,file);}catch{}finally{await fs.rm(temp,{force:true});}}
export class Recordings{
 constructor(w){this.w=w;this.processing=new Set();this.finalizing=new Map();}
 async create({course,lesson,customLabel,mimeType='audio/webm'}){if(!course&&!customLabel?.trim())throw Error('Select a class or enter Others');if(course&&!/^STUDIES\/[^/]+$/.test(course))throw Error('Invalid class folder');if(!['audio/webm','audio/webm;codecs=opus','audio/ogg;codecs=opus','audio/mp4'].includes(mimeType))throw Error('Unsupported recording format');if(lesson&&(!course||!lesson.startsWith(course+'/lessons/')&&!lesson.startsWith(course+'/GPT lessons/')))throw Error('Choose a lesson from the selected class');if(course)await this.w.resolve(course);const id=randomUUID(),created=new Date().toISOString(),day=localDateKey(new Date(),this.w.get('settings','canvas')?.timezone||deviceTimeZone()),folder=path.posix.join(course||'recordings/others',course?'recordings':'',day,id);await fs.mkdir(await this.w.resolve(folder+'/.chunks'),{recursive:true});return this.w.put('recording',id,{id,course,lesson,customLabel:customLabel?.trim(),mimeType,created,folder,status:'recording'});}
 get(id){const r=this.w.get('recording',id);if(!r)throw Error('Recording not found');return r;}
 async append(id,sequence,bytes){const r=this.get(id);if(r.audioPath)throw Error('Recording finished');if(!Number.isInteger(sequence)||sequence<0||sequence>100000||!bytes.length||bytes.length>12*1024*1024)throw Error('Invalid audio chunk');const dest=await this.w.resolve(r.folder+'/.chunks/'+sequence);try{await fs.writeFile(dest,bytes,{flag:'wx'});}catch(e){if(e.code!=='EEXIST')throw e;const old=await fs.readFile(dest);if(!old.equals(bytes))throw Error('Conflicting audio chunk');}return {ok:true};}
 async finish(id,options){if(this.finalizing.has(id))return this.finalizing.get(id);const job=this.finalize(id,options).finally(()=>this.finalizing.delete(id));this.finalizing.set(id,job);return job;}
 async finalize(id,{chunks,duration=0}){const r=this.get(id);if(r.audioPath)return r;if(chunks==null){const saved=(await fs.readdir(await this.w.resolve(r.folder+'/.chunks'))).filter(n=>/^\d+$/.test(n)).map(Number).sort((a,b)=>a-b);if(saved.some((n,i)=>n!==i))throw Error('Missing audio chunk. Restore local pending uploads before recovery.');chunks=saved.length;}if(!Number.isFinite(duration)||duration<0)throw Error('Invalid recording duration');if(!Number.isInteger(chunks)||chunks<1||chunks>100000)throw Error('Audio chunk count required');const ext=r.mimeType.includes('mp4')?'m4a':r.mimeType.includes('ogg')?'ogg':'webm',audioPath=r.folder+'/audio.'+ext,temp=await this.w.resolve(audioPath+'.part'),out=await fs.open(temp,'w');try{for(let i=0;i<chunks;i++){const bytes=await fs.readFile(await this.w.resolve(r.folder+'/.chunks/'+i));await out.write(bytes);}await out.sync();}finally{await out.close();}const target=await this.w.resolve(audioPath);await fs.rename(temp,target);if(ext==='webm')await fixWebmDuration(target);const result=this.w.put('recording',id,{...r,audioPath,duration,status:'queued',completed:new Date().toISOString()});await this.w.scan();return result;}
 async process(id,{transcribe,summarize}){
  if(this.processing.has(id))return;this.processing.add(id);let r=this.get(id);
  try{
   if(!r.audioPath)throw Error('Save recording audio before processing');
   const transcriptPath=r.transcriptPath||r.folder+'/transcript.md';
   const transcript=await this.w.resolve(transcriptPath);
   let text=await fs.readFile(transcript,'utf8').catch(e=>{if(e.code==='ENOENT')return null;throw e;});
   if(text===null){
    r=this.w.put('recording',id,{...r,status:'transcribing',error:null});
    const result=await transcribe(await this.w.resolve(r.audioPath));
    if(!result.text?.trim())throw Error('Transcript is empty. Check the microphone and retry.');
    await fs.writeFile(transcript+'.part',result.text,{flag:'w'});
    await fs.rename(transcript+'.part',transcript);
    await fs.writeFile(await this.w.resolve(r.folder+'/.transcription.json'),JSON.stringify(result.segments||[]));
    text=result.text;r={...r,segments:result.segments};
   }
   if(!text.trim())throw Error('Saved transcript is empty. Check the audio before retrying.');
   r=this.w.put('recording',id,{...r,transcriptPath,status:'summarising',error:null});
   const output=await summarize(r);
   if(!output?.startsWith(r.folder+'/'))throw Error('Summary must be saved inside this recording folder');
   if(!(await fs.readFile(await this.w.resolve(output),'utf8')).trim())throw Error('Summary is empty. Retry processing to create the takeaways.');
   r=this.w.put('recording',id,{...r,summaryPath:output,status:'ready',error:null});
  }catch(e){this.w.put('recording',id,{...r,status:'failed',error:e.message});}
  finally{this.processing.delete(id);await this.w.scan();}
 }
}
