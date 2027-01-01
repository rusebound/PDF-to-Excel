"""Conservative Turkish scalar parsing and round-trip Excel verification."""
from datetime import datetime,date
from decimal import Decimal,InvalidOperation
import math,re
from zipfile import ZipFile
from xml.etree.ElementTree import iterparse
from openpyxl.utils import get_column_letter
from openpyxl.utils.cell import coordinate_from_string,column_index_from_string

_DATE=re.compile(r'[0-9]{2}\.[0-9]{2}\.[0-9]{4}')
_AMOUNT=re.compile(r'(?P<sign>[+-]?)(?P<integer>[0-9]+|[0-9]{1,3}(?:\.[0-9]{3})+|[0-9]{1,3}(?:[ \u00a0\u202f][0-9]{3})+)(?:,(?P<fraction>[0-9]+))?')
_CURRENCY=r'(?:\u20ba|TRY|TL)'

_EN_AMOUNT=re.compile(r'(?P<sign>[+-]?)(?P<integer>[0-9]+|[0-9]{1,3}(?:,[0-9]{3})+)(?:\.(?P<fraction>[0-9]+))?')
_ISO_DATE=re.compile(r'[0-9]{4}-[0-9]{2}-[0-9]{2}')
def infer_locale(rows):
    headers={str(v).strip().casefold() for row in rows[:2] for v in row}
    en=bool(headers & {'amount','date','price','total','quantity','balance','tax','unit price','description'})
    tr=bool(headers & {'tutar','tarih','fiyat','toplam','miktar','bakiye','a\u00e7\u0131klama','adet','kdv'})
    for row in rows:
        for raw in row:
            s=str(raw).strip()
            if re.fullmatch(r'[+-]?\d{1,3}(?:,\d{3})+\.\d+',s) or re.fullmatch(r'[+-]?\d+\.\d{1,2}',s):en=True
            if re.fullmatch(r'[+-]?\d{1,3}(?:\.\d{3})+,\d+',s) or re.fullmatch(r'[+-]?\d+,\d{1,2}',s):tr=True
    return 'en' if en and not tr else 'tr' if tr and not en else 'unknown'

def typed(raw,locale='tr'):
    s=str(raw).strip()
    if not s:return None,'empty'
    if locale=='text':return s,'text'
    if _ISO_DATE.fullmatch(s):
        try:
            d=date.fromisoformat(s)
            if d>=date(1900,1,1):return d,'date'
        except ValueError:pass
        return s,'text'
    if _DATE.fullmatch(s):
        try:
            d=datetime.strptime(s,'%d.%m.%Y').date()
            if d>=date(1900,1,1):return d,'date'
        except ValueError:pass
        return s,'text'
    sample=s
    parens=sample.startswith('(') and sample.endswith(')')
    if parens:sample=sample[1:-1].strip()
    pre=re.match(r'(?i)^'+_CURRENCY+r'\s*',sample)
    if pre:sample=sample[pre.end():].strip()
    post=re.search(r'(?i)\s*'+_CURRENCY+r'$',sample)
    if post:
        if pre:return s,'text'
        sample=sample[:post.start()].strip()
    selected=locale
    if selected.startswith("auto:"):
        trm=_AMOUNT.fullmatch(sample);enm=_EN_AMOUNT.fullmatch(sample)
        if trm and not enm:selected="tr"
        elif enm and not trm:selected="en"
        else:selected=selected[5:]
    if selected=='unknown':
        if re.fullmatch(r'[+-]?\d{1,3}[.,]\d{3}',sample):return s,'text'
        trm=_AMOUNT.fullmatch(sample);enm=_EN_AMOUNT.fullmatch(sample)
        if trm and enm and ('.' in sample or ',' in sample):return s,'text'
        selected='en' if enm and not trm else 'tr'
    m=(_EN_AMOUNT if selected=='en' else _AMOUNT).fullmatch(sample)
    if not m:return s,'text'
    sign,integer,fraction=m.group('sign','integer','fraction')
    if parens and sign:return s,'text'
    integer=integer.replace(',','') if selected=='en' else re.sub(r'[. \u00a0\u202f]','',integer)
    if len(integer)>1 and integer.startswith('0'):return s,'text'
    if len(integer)>15 or len(fraction or '')>15:return s,'text'
    if len((integer+(fraction or '')).lstrip('0').rstrip('0'))>15:return s,'text'
    # Excel accepts only 15 significant decimal digits. Reject lossy casts.
    normalized=('-' if parens or sign=='-' else '')+integer+('.'+fraction if fraction else '')
    try:
        dec=Decimal(normalized)
        value=float(dec)
        if not math.isfinite(value) or Decimal(str(value))!=dec:return s,'text'
        # Negative zero is meaningful source notation but Excel cannot keep it.
        if dec.is_zero() and dec.is_signed():return s,'text'
        return value,'number'
    except (InvalidOperation,ValueError,OverflowError):return s,'text'

def number_format(raw,locale='tr'):
    s=str(raw)
    if locale.startswith("auto:"):
        trm=_AMOUNT.fullmatch(s);enm=_EN_AMOUNT.fullmatch(s)
        locale="en" if enm and not trm else "tr" if trm and not enm else locale[5:]
    if locale=='unknown':locale='en' if _EN_AMOUNT.fullmatch(s) and not _AMOUNT.fullmatch(s) else 'tr'
    m=re.search(r'\.([0-9]+)$' if locale=='en' else r',([0-9]+)',s)
    return '#,##0.'+'0'*max(2,len(m.group(1))) if m else '#,##0.########'

def verify_table_workbook(probe,path,tables,max_rows,check_cancel):
    """Check each persisted cell, type, format, sheet shape and merge range."""
    expected_count=sum((len(t.rows)+max_rows-1)//max_rows for t in tables)
    if len(probe.worksheets)!=expected_count:raise ValueError('sheet count mismatch')
    si=0
    with ZipFile(path) as archive:
        for tab in tables:
            for start in range(0,len(tab.rows),max_rows):
                check_cancel();ws=probe.worksheets[si];si+=1
                end=min(len(tab.rows),start+max_rows);width=len(tab.rows[0])
                if (ws.max_row,ws.max_column)!=(end-start,width):raise ValueError('worksheet dimensions mismatch')
                for idx,row in enumerate(ws.iter_rows(min_row=1,max_row=end-start,max_col=width)):
                    if idx%200==0:check_cancel()
                    for col,(c,raw) in enumerate(zip(row,tab.rows[start+idx])):
                        locale=tab.locale_at(start+idx,col) if hasattr(tab,'locale_at') else 'tr'
                        expected,kind=typed(raw,locale);actual=c.value
                        if kind=='empty':ok=actual is None
                        elif kind=='date':ok=(isinstance(actual,datetime) and actual.date()==expected and actual.time()==datetime.min.time() and c.data_type=='d' and c.number_format=='DD.MM.YYYY')
                        elif kind=='number':ok=(type(actual) in (int,float) and Decimal(str(actual))==Decimal(str(expected)) and c.data_type=='n' and c.number_format=='General')
                        else:ok=(actual==expected and c.data_type=='s')
                        if not ok:raise ValueError(f'cell readback mismatch: sheet {si}, row {idx+1}, col {getattr(c,"column","?")}')
                wanted=set()
                for r,c,r2,c2 in tab.merges:
                    if start<=r<end:
                        wanted.add(f'{get_column_letter(c+1)}{r-start+1}:{get_column_letter(c2+1)}{r2-start+1}')
                found=set()
                with archive.open(ws._worksheet_path) as xml:
                    for _,node in iterparse(xml,events=('end',)):
                        if node.tag.endswith('}mergeCell'):found.add(node.get('ref'))
                        elif node.tag.endswith('}c'):
                            col,rr=coordinate_from_string(node.get('r',''))
                            if rr<1 or rr>end-start or column_index_from_string(col)>width:
                                raise ValueError('unexpected cell outside verified geometry')
                        elif node.tag.endswith('}row'):
                            rr=int(node.get('r','0'))
                            if rr<1 or rr>end-start:
                                raise ValueError('unexpected row outside verified geometry')
                        node.clear()
                if found!=wanted:raise ValueError('merged range readback mismatch')
