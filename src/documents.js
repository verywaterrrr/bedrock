import {spawn} from 'node:child_process';import {fileURLToPath} from 'node:url';import readline from 'node:readline';import path from 'node:path';
import {externalAssetPath,pythonRuntime} from './python-runtime.js';
import {OfficeParser} from 'officeparser';
import fs from 'node:fs/promises';
export const python=pythonRuntime();
const script=externalAssetPath(fileURLToPath(new URL('../scripts/documents.py',import.meta.url)));
const officeExtensions=new Set(['.docx','.pptx','.xlsx','.odt','.odp','.ods']);
async function extractOffice(file){const ast=await OfficeParser.parseOffice(file),{value}=await ast.to('text',{includeImages:false,textConfig:{preserveLayout:false,renderNotes:false}}),text=String(value||'').slice(0,250000);const collect=node=>node.children?.length?node.children.map(collect).filter(Boolean).join(' '):(node.text||'');const slides=ast.content.filter(n=>n.type==='slide').map((n,i)=>({number:i+1,text:collect(n).slice(0,20000)}));return {text,slides,status:'indexed',extractor:'office-v2'};}

async function extractPdf(file){
 const {getDocument}=await import('pdfjs-dist/legacy/build/pdf.mjs');
 const task=getDocument({data:new Uint8Array(await fs.readFile(file)),useSystemFonts:true});
 try{const doc=await task.promise,pages=[];for(let i=1;i<=doc.numPages;i++){const page=await doc.getPage(i),content=await page.getTextContent();pages.push({number:i,text:content.items.map(item=>item.str||'').join(' ').slice(0,20000)});page.cleanup();}const text=pages.map(p=>p.text).join('\n').slice(0,250000);return {text,pages,slides:[],status:text.trim()?'indexed':'no-text-layer',extractor:'pdfjs-v1'};}finally{await task.destroy();}
}
export async function documentTask(request,onItem){
 if(request.action==='extract'&&path.extname(request.path).toLowerCase()==='.pdf')return extractPdf(request.path);
 if(request.action==='extract'&&officeExtensions.has(path.extname(request.path).toLowerCase()))return extractOffice(request.path);
 if(request.action==='index'&&onItem){const legacy=[];for(const item of request.files){const ext=path.extname(item.absolute).toLowerCase();if(!officeExtensions.has(ext)&&ext!=='.pdf'){legacy.push(item);continue;}try{onItem({path:item.path,result:await (ext==='.pdf'?extractPdf(item.absolute):extractOffice(item.absolute))});}catch(error){onItem({path:item.path,result:{text:'',slides:[],status:'error',error:String(error.message||error).slice(0,250)}});}}if(!legacy.length)return;request={...request,files:legacy};}
 return new Promise((resolve,reject)=>{const child=spawn(python,[script],{stdio:['pipe','pipe','pipe']});let output='',error='';child.stderr.on('data',d=>error+=d.toString().slice(0,1000));if(onItem){readline.createInterface({input:child.stdout}).on('line',l=>{try{onItem(JSON.parse(l));}catch(e){reject(e);}});}else child.stdout.on('data',d=>output+=d);child.on('error',reject);child.on('close',code=>{if(code)return reject(new Error(error||output||'Document task failed'));try{resolve(output?JSON.parse(output):{ok:true});}catch(e){reject(e);}});child.stdin.end(JSON.stringify(request));});
}
