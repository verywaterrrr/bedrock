import json,sys,datetime
from openpyxl import load_workbook
from openpyxl.utils import get_column_letter
request=json.load(sys.stdin)
wb=load_workbook(request['path'],data_only=False,read_only=False)
try:
 sheet=request.get('sheet') or wb.sheetnames[0]
 if sheet not in wb.sheetnames: raise ValueError('Worksheet not found')
 ws=wb[sheet];limit_rows=1000;limit_cols=100
 cells=list(ws.iter_rows(max_row=min(ws.max_row,limit_rows),max_col=min(ws.max_column,limit_cols)))
 used=[(r,c) for r,row in enumerate(cells,1) for c,x in enumerate(row,1) if x.value is not None]
 height=max((r for r,c in used),default=1);width=max((c for r,c in used),default=1)
 for merged in ws.merged_cells.ranges:
  height=max(height,min(merged.max_row,limit_rows));width=max(width,min(merged.max_col,limit_cols))
 values=load_workbook(request['path'],data_only=True,read_only=True)
 cached_rows=list(values[sheet].iter_rows(max_row=height,max_col=width,values_only=True))
 def text(value):
  if value is None:return ''
  if isinstance(value,(datetime.datetime,datetime.date,datetime.time)):return value.isoformat()
  return str(value)
 def cell(x):
  formula=x.value if x.data_type=='f' else None
  cached=cached_rows[x.row-1][x.column-1] if formula else x.value
  color=x.fill.fgColor
  background=('#'+color.rgb[-6:]) if x.fill.patternType=='solid' and color.type=='rgb' else None
  return {'text':text(cached) if cached is not None else text(x.value),'formula':formula,'bold':bool(x.font.bold),'background':background,'align':x.alignment.horizontal if x.alignment.horizontal in ['left','center','right'] else None,'format':x.number_format}
 result={'sheets':wb.sheetnames,'sheet':sheet,'columns':[{'name':get_column_letter(c),'width':max(60,min(360,(ws.column_dimensions[get_column_letter(c)].width or 13)*7))} for c in range(1,width+1)],'rows':[[cell(x) for x in row[:width]] for row in cells[:height]],'truncated':ws.max_row>limit_rows or ws.max_column>limit_cols,'merged':[str(r) for r in ws.merged_cells.ranges]}
 print(json.dumps(result));values.close()
finally:wb.close()
