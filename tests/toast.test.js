import {test} from 'node:test';
import assert from 'node:assert/strict';
import {toast} from '../web/dom.js';

test('feedback remains visible above an open modal dialog',()=>{
 const message={style:{},textContent:''};
 const dialog={append(element){this.child=element;}};
 const original=globalThis.document;
 globalThis.document={getElementById:()=>message,querySelector:()=>dialog,body:{append(){}}};
 try{toast('Outlook is not configured');assert.equal(dialog.child,message);assert.equal(message.textContent,'Outlook is not configured');}
 finally{globalThis.document=original;}
});
