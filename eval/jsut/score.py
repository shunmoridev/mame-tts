"""読みとアクセント型の正解率を出す。定義は README.md"""
import json, sys, types
P = types.ModuleType('chibi_yomi'); P.__path__ = ['chibi-yomi/src/chibi_yomi']; sys.modules['chibi_yomi'] = P
from chibi_yomi import evaluate as E
from chibi_yomi.prepare.haqumei import safe_reading
rows = json.load(open('rows.json', encoding='utf-8')); ref = [E.jsut_analysis(r['symbols']) for r in rows]
def analyze(o):
    try: return E.analysis_of(o) if o else None
    except Exception: return None
A = {'mame-yomi': [analyze(o) for o in json.load(open('out.json', encoding='utf-8'))], 'Haqumei': [analyze(safe_reading(r['text'])) for r in rows]}
right = {k: [E.same_reading(a, r) for a, r in zip(v, ref)] for k, v in A.items()}
both = [i for i in range(len(rows)) if all(v[i] for v in right.values())]; total = 0; hit = dict.fromkeys(A, 0)
for i in both:
    spans = set(E.phrases(ref[i])).intersection(*(E.phrases(v[i]) for v in A.values())); total += len(spans)
    for k, v in A.items(): hit[k] += sum(v[i].pitch[a:b] == ref[i].pitch[a:b] for a, b in spans)
print(f'アクセント型は、両方が正しく読んだ{len(both)}文の{total}句で測る')
for k in A: print(f'{k}: 読み {sum(right[k])}/{len(rows)} = {sum(right[k]) / len(rows):.1%}、アクセント型 {hit[k] / total:.1%}')
