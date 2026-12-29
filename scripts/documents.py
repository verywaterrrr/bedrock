import sys,json,os,re,zipfile
from pathlib import Path

def extract(p):
    suffix=Path(p).suffix.lower();result={'text':'','slides':[],'status':'indexed'}
    try:
        if suffix=='.pdf':
            from pypdf import PdfReader
            doc=PdfReader(p)
            pages=[{'number':i+1,'text':(page.extract_text() or '')[:20000]} for i,page in enumerate(doc.pages)]
            result['pages']=pages;result['text']='\n'.join(x['text'] for x in pages)[:250000]
            if not result['text'].strip():result['status']='no-text-layer'
        elif suffix=='.pptx':
            from pptx import Presentation
            for i,slide in enumerate(Presentation(p).slides):
                texts=[]
                for shape in slide.shapes:
                    if shape.has_text_frame:texts.append(shape.text)
                    if shape.has_table:texts.extend(' | '.join(c.text for c in row.cells) for row in shape.table.rows)
                result['slides'].append({'number':i+1,'text':'\n'.join(texts),'visuals':sum(1 for sh in slide.shapes if sh.shape_type in [3,13])})
            result['text']='\n'.join('Slide '+str(x['number'])+'\n'+x['text'] for x in result['slides'])[:250000]
        elif suffix=='.docx':
            from docx import Document
            d=Document(p);result['text']='\n'.join([x.text for x in d.paragraphs]+[' | '.join(c.text for c in row.cells) for t in d.tables for row in t.rows])[:250000]
        elif suffix=='.xlsx':
            from openpyxl import load_workbook
            wb=load_workbook(p,read_only=True,data_only=False);rows=[]
            for ws in wb:
                rows.append(ws.title)
                for row in ws.iter_rows(max_row=min(ws.max_row or 0,10000),values_only=True):rows.append(' | '.join(str(v) if v is not None else '' for v in row))
            result['text']='\n'.join(rows)[:250000];wb.close()
        elif suffix in ['.md','.txt','.py','.js','.ts','.css','.json','.csv','.html']:
            result['text']=Path(p).read_text(errors='replace')[:250000]
            if suffix=='.html':result['text']=re.sub('<[^>]+>',' ',result['text'])
        else:result['status']='unsupported'
    except Exception as e:result={'text':'','slides':[],'status':'error','error':type(e).__name__+': '+str(e)[:250]}
    return result

def create(p,kind,title):
    if kind=='docx':
        from docx import Document
        d=Document();d.add_heading(title,0);d.save(p)
    elif kind=='xlsx':
        from openpyxl import Workbook
        w=Workbook();w.active.title='Sheet1';w.save(p)
    elif kind=='pptx':
        from pptx import Presentation
        r=Presentation();s=r.slides.add_slide(r.slide_layouts[0]);s.shapes.title.text=title;r.save(p)
    else:raise ValueError('Unsupported creation type')
    return {'ok':True}

def handle(req):
    action=req['action']
    if action=='extract':return extract(req['path'])
    if action=='create':return create(req['path'],req['type'],req['title'])
    if action=='validate':
        with zipfile.ZipFile(req['path']) as z:return {'valid':z.testzip() is None,'entries':len(z.namelist())}
    if action=='index':
        for item in req['files']:
            print(json.dumps({'path':item['path'],'result':extract(item['absolute'])}),flush=True)
        return None
    raise ValueError('Unknown action')

try:
    r=handle(json.load(sys.stdin))
    if r is not None:print(json.dumps(r))
except Exception as e:
    print(json.dumps({'error':str(e)}));sys.exit(1)
