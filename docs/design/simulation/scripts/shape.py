import json,sys
def shape(o,depth=0,maxd=int(sys.argv[2]) if len(sys.argv)>2 else 3):
    if isinstance(o,dict): return {k:shape(v,depth+1,maxd) for k,v in o.items()} if depth<maxd else "{…%d keys}"%len(o)
    if isinstance(o,list): return ([shape(o[0],depth+1,maxd)]+([f"…({len(o)})"] if len(o)>1 else [])) if o else []
    if isinstance(o,str): return o[:70]+("…" if len(o)>70 else "")
    return o
txt=open(sys.argv[1]).read()
try: d=json.loads(txt)
except Exception: print(txt[:1500]); sys.exit()
print(json.dumps(shape(d),ensure_ascii=False,indent=1))
