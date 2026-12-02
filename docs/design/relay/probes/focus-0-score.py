# Read-only scoring of focus phrases over this repository's documents (S038 sections C and I).
# Usage: python3 -I focus-0-score.py <repo root> "<phrase>"...  ; RESTRICT=0246,0191,0244 RESTRICT_REFS="the one about expiry" restricts to menu candidates.
# score_existing mirrors scoreReference (src/intake/index.ts:1406-1440); coverage/tokmatch are the proposed rules. Throwaway probe, not product code.
import re,sys,os,glob,json
repo=sys.argv[1]
def norm(s): return re.sub(r'\s+',' ',re.sub(r'[^a-z0-9]+',' ',s.lower())).strip()
GENERIC={"app","project","site","website","tool"}
def score_existing(ref,cand):
    r=norm(ref); c=norm(cand)
    if not r or not c: return 0
    if r==c: return 1
    if c in r: return 0.96 if len(c)>=4 else 0.82
    if r in c: return 0.9 if len(r)>=4 else 0.72
    rt={t for t in r.split(' ') if t not in GENERIC}; ct=[t for t in c.split(' ') if t not in GENERIC]
    if not rt or not ct: return 0
    ov=len([t for t in ct if t in rt])
    return 0 if ov==0 else min(0.88, ov/len(ct))
STOP={"the","a","an","that","this","it","its","one","of","in","to","for","about","on","with","and","my","our","is"}
KIND={"design":"design","decision":"decision","plan":"plan","action":"action","fix":"action","bug":"action"}
def tokmatch(a,b):
    if a==b: return True
    n=0
    while n<min(len(a),len(b)) and a[n]==b[n]: n+=1
    return n>=5 and len(a)-n<=2 and len(b)-n<=2
def content(ref):
    toks=[t for t in norm(ref).split(' ') if t and t not in STOP]
    kinds=[KIND[t] for t in toks if t in KIND]
    toks=[t for t in toks if t not in KIND]
    return toks,kinds
def coverage(ref,cand_text):
    toks,_=content(ref)
    if not toks: return 0.0
    ct=[t for t in norm(cand_text).split(' ') if t]
    return sum(1 for t in toks if any(tokmatch(t,c) for c in ct))/len(toks)
def fm(path):
    s=open(path,encoding='utf-8').read()
    m=re.match(r'---\n(.*?)\n---',s,re.S)
    return m.group(1) if m else ''
cands=[]
for p in glob.glob(os.path.join(repo,'docs/decisions/*.md')):
    f=fm(p)
    g=lambda k: (re.search(r'^'+k+r':\s*"?(.*?)"?\s*$',f,re.M) or [None,''])[1]
    if 'type: decision' not in f: continue
    cands.append({"kind":"decision","id":g('id'),"slug":g('slug'),"title":g('question'),"status":g('status')})
for p in glob.glob(os.path.join(repo,'docs/plans/*.md')):
    f=fm(p)
    if 'type: plan' not in f: continue
    slug=(re.search(r'^slug:\s*(.*)$',f,re.M) or [None,''])[1]
    title=(re.search(r'^title:\s*"?(.*?)"?$',f,re.M) or [None,''])[1]
    status=(re.search(r'^status:\s*(\S+)',f,re.M) or [None,''])[1]
    cands.append({"kind":"plan","id":slug,"slug":slug,"title":title or slug.replace('-',' '),"status":status})
    for am in re.finditer(r'^  - id:\s*(\S+)\n    title:\s*"?(.*?)"?\n    status:\s*(\S+)',f,re.M):
        cands.append({"kind":"action","id":am.group(1),"slug":am.group(1),"title":am.group(2),"status":am.group(3),"plan":slug})
for p in glob.glob(os.path.join(repo,'docs/design/*/record.yaml')):
    d=os.path.basename(os.path.dirname(p))
    cands.append({"kind":"design","id":d,"slug":d,"title":d+" design brief","status":"proposed"})
LIVE={"open":3,"active":3,"proposed":2,"draft":2,"blocked":3,"gated":3}
ONLY=None
def resolve(ref,limit=8):
    toks,kinds=content(ref)
    rows=[]
    for c in (ONLY or cands):
        if kinds and kinds[0]!="action" and c["kind"]!=kinds[0]: continue
        text=c["slug"]+" "+c["title"]+" "+c["id"]
        cov=coverage(ref,text)
        if cov==0: continue
        exact=1 if any(t.isdigit() and t==c["id"] for t in toks) else 0
        kb=1 if (kinds and c["kind"]==kinds[0]) else 0
        rows.append((cov, exact, kb*10+LIVE.get(c["status"],0), c))
    rows.sort(key=lambda r:(-r[0],-r[1],-r[2],r[3]["kind"],r[3]["slug"]))
    full=[r for r in rows if r[0]==1.0]
    if full and full[0][1]==1: full=[r for r in full if r[1]==1]
    if len(full)==1: outcome="CONFIRM"
    elif len(full)>1: outcome=f"QUESTION({len(full)} full matches; shows top 3)"
    elif rows: outcome="QUESTION(partial only; never confirms)"
    else: outcome="UNRESOLVED"
    return toks,kinds,rows[:limit],len(rows),outcome,len(full)
print("candidates:",len(cands), {k:sum(1 for c in cands if c['kind']==k) for k in ['decision','plan','action','design']})
for ref in sys.argv[2:]:
    toks,kinds,rows,n,outcome,nf=resolve(ref)
    print("\n##",repr(ref),"content",toks,"kind",kinds,"any-match",n,"full",nf,"=>",outcome)
    for cov,kb,lv,c in rows[:5]: print(f"  cov={cov:.2f} exactid={kb} live={lv} {c['kind']} {c['id']} [{c['status']}] {c['title'][:70]}")

if os.environ.get("RESTRICT"):
    ids=os.environ["RESTRICT"].split(",")
    ONLY=[c for c in cands if c["kind"]=="decision" and c["id"] in ids and "relay" in c["slug"]]
    print("\nRESTRICTED to", [(c['id'],c['slug'][:40]) for c in ONLY])
    for ref in os.environ["RESTRICT_REFS"].split("|"):
        toks,kinds,rows,n,outcome,nf=resolve(ref)
        print("##",repr(ref),"full",nf,"=>",outcome, [(r[3]['id'],r[0]) for r in rows])

# Comparison with today's scoreReference (produced the "existing scoreReference best" lines of the output file).
if os.environ.get("COMPARE"):
    for ref in os.environ["COMPARE"].split("|"):
        best=sorted(((max(score_existing(ref,c['slug']),score_existing(ref,c['title'])),c['kind'],c['id']) for c in cands),reverse=True)[:3]
        print(repr(ref),'existing scoreReference best:',[(round(b[0],2),b[1],b[2]) for b in best],'n>=0.55:',sum(1 for c in cands if max(score_existing(ref,c['slug']),score_existing(ref,c['title']))>=0.55))
