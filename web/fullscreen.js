import {toast} from './dom.js';
export function setupFullscreen(){
 function leaveFallback(){document.querySelector('.document-preview.full-window')?.classList.remove('full-window');}
 document.addEventListener('click',async e=>{if(!e.target.closest('[data-fullscreen]'))return;const surface=document.getElementById('documentPreview');if(!surface)return;try{if(document.fullscreenElement)await document.exitFullscreen();else if(surface.classList.contains('full-window'))leaveFallback();else if(surface.requestFullscreen)await surface.requestFullscreen();else surface.classList.add('full-window');}catch{surface.classList.add('full-window');toast('Document expanded. Press Escape to return.');}});
 document.addEventListener('keydown',e=>{if(e.key==='Escape')leaveFallback();});
}
