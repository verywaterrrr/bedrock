import {externalTools} from './external-tools.js';
import {ensurePreview} from './previews.js';
import fs from 'node:fs/promises';import path from 'node:path';import {execFile} from 'node:child_process';import {promisify} from 'node:util';
const exec=promisify(execFile);
export async function renderSlides(w,source,revision){const dir=path.join(w.data,'slides',revision);await fs.mkdir(dir,{recursive:true});const manifest=path.join(dir,'manifest.json');try{return JSON.parse(await fs.readFile(manifest,'utf8'));}catch{}const pdf=(await ensurePreview(w,source)).path;await exec(externalTools().pdftoppm,['-jpeg','-scale-to','1100',pdf,path.join(dir,'slide')],{timeout:120000});const images=(await fs.readdir(dir)).filter(n=>/^slide-\d+\.jpg$/.test(n)).sort((a,b)=>Number(a.match(/\d+/)[0])-Number(b.match(/\d+/)[0])).map(n=>path.join(dir,n));if(!images.length)throw Error('No slide images were rendered');await fs.writeFile(manifest,JSON.stringify(images));return images;}
