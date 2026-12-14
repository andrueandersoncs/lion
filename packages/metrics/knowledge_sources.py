"""Read local Lion user events only. Never publish chat contents or worker prompts."""
import hashlib
import json
import os
from pathlib import Path
import re
import sqlite3
import subprocess
import sys

os.umask(0o077)
home = Path.home()
private = Path(subprocess.check_output(
    ['git','rev-parse','--path-format=absolute','--git-common-dir'],text=True
).strip()) / 'lion-integration'
private.mkdir(mode=0o700,exist_ok=True)
events = {}
def add(session, key, turn, content, annotations):
    if key in events:
        raise ValueError(f'duplicate event {key}')
    events[key] = dict(session=session, id=key, turn=turn, content=content,
                       annotations=annotations)

def codex(path):
    with path.open() as stream:
        meta = json.loads(next(stream))['payload']
        cwd = Path(meta['cwd'])
        origin = meta.get('git',{}).get('repository_url','').removesuffix('.git')
        if isinstance(meta.get('source'),dict):
            return
        if not (origin.endswith('andrueandersoncs/lion') or
                cwd.resolve() == Path.cwd() or
                re.fullmatch('lion-(smoke|factory-wt)-[a-zA-Z0-9]+',cwd.name)):
            return
        pending = []
        for line in stream:
            event = json.loads(line)
            p = event['payload']
            if event['type']=='response_item' and p.get('role')=='user':
                for item in p['content']:
                    text=item.get('text','')
                    if text and not text.startswith(('# AGENTS.md instructions','<environment_context>', '<image name=','</image>','<codex_internal_context ')):
                        pending.append(text)
            if event['type']!='event_msg' or p.get('type')!='item_completed':
                continue
            item=p['item']
            if item['type']!='UserMessage':
                continue
            notes=[]
            for part in item['content']:
                text=part.get('text','')
                if text in pending:
                    pending.remove(text)
                if '<response-annotations>' in text:
                    raw=text.split('<response-annotations>',1)[1].split('</response-annotations>',1)[0]
                    notes.extend(json.loads(raw))
            add(meta['id'],item['id'],p['turn_id'],item['content'],notes)
        if pending:
            raise ValueError(f'{meta["id"]} has {len(pending)} unpaired user inputs')

def fields(data):
    """Decode only length-delimited and scalar fields in the observed message format."""
    pos=0
    def number():
        nonlocal pos
        value=0
        for shift in range(0,70,7):
            byte=data[pos]
            pos+=1
            value |= (byte&127)<<shift
            if byte<128:
                return value
        raise ValueError('invalid varint')
    while pos<len(data):
        tag=number()
        wire=tag&7
        if wire==0:
            yield tag>>3,number()
            continue
        size=number() if wire==2 else {1:8,5:4}[wire]
        if pos+size>len(data):
            raise ValueError('truncated field')
        yield tag>>3,data[pos:pos+size]
        pos+=size

def antigravity(base):
    def db(path):
        return sqlite3.connect(path.as_uri()+'?mode=ro',uri=True)
    if not (base/'conversation_summaries.db').exists():
        return
    with db(base/'conversation_summaries.db') as catalog:
        rows=catalog.execute("""select conversation_id, workspace_uris from conversation_summaries
            where last_modified_time >= '2026-12-12' and workspace_uris like '%lion%' and nesting_depth=0 and source=''""")
        selected=set()
        for session,uris in rows:
            if not any('/lion/' in uri.rstrip('/')+'/' for uri in json.loads(uris)):
                continue
            selected.add(session)
            annotations=base/'annotations'/(session+'.pbtxt')
            if annotations.is_file():
                selected.update(re.findall(r'side_question_cascade_ids:\s*"([a-f0-9-]+)"',annotations.read_text()))
        for session in sorted(selected):
            with db(base/'conversations' /(session+'.db')) as conn:
                for i,blob in conn.execute('select idx,step_payload from steps where step_type=14 order by idx'):
                    body=list(fields(dict(fields(blob))[19]))
                    parts=[]
                    notes=[]
                    for k,value in body:
                        if k!=3:
                            continue
                        for j,part in fields(value):
                            if j==1:
                                parts.append(part.decode())
                            elif j==2 and 11 in dict(fields(part)):
                                notes.append(dict(text=dict(fields(dict(fields(part))[11]))[1].decode()))
                    raw=dict(body).get(2,b'').decode()
                    if raw.count('@[Quote]')!=len(notes) or not (raw or parts):
                        raise ValueError(f'unparsed message {session}/{i}')
                    for note in notes:
                        note['annotation']=raw
                    add(session,f'{session}/{i}',str(i),dict(raw=raw,parts=parts),notes)

for folder in ('sessions','archived_sessions'):
    for path in sorted((home/'.codex'/folder).rglob('*.jsonl')):
        codex(path)
antigravity(home/'.gemini/antigravity')
if not events:
    sys.exit('No local sources available')
archive=private/'messages'
archive.mkdir(exist_ok=True)
def save(value):
    data=json.dumps(value,sort_keys=True,ensure_ascii=False,separators=(',',':')).encode()
    digest=hashlib.sha256(data).hexdigest()
    return store(data,digest)

def store(data,digest):
    path=archive/digest
    if not path.exists():
        path.write_bytes(data)
    if path.read_bytes()!=data:
        raise ValueError('archive integrity failure')
    return digest

result=[]
for key,m in sorted(events.items()):
    attachments=[]
    if isinstance(m['content'],list):
        for part in m['content']:
            paths=re.findall(r'/Users/[^\s]+/pasted-text-\d+.txt',part.get('text',''))
            if part['type']=='local_image':
                paths.append(part['path'])
            for path in paths:
                data=Path(path).read_bytes()
                attachments.append(store(data,hashlib.sha256(data).hexdigest()))
    m['attachments']=attachments
    result.append([m['session'],key,m['turn'],save(m),[save(n) for n in m['annotations']]])
print(json.dumps(result))
