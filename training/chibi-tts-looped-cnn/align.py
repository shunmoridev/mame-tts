"""つづりの各文字に、発音のかたまり(0〜3個)を割り当てる。EMで学ぶ。英語の音素と片仮名の両方"""
import re,json,math,collections,random
from multiprocessing import Pool
def load():
    cmu=collections.defaultdict(list)
    for l in open('cmudict.dict',encoding='utf-8'):
        w,*p=l.split('#')[0].split(); w=re.sub(r'\(\d+\)$','',w)
        if re.fullmatch(r"[a-z][a-z']*",w) and len(w)<=24 and not(len(w)>1 and not re.search("[aeiouy]",w)): cmu[w].append(p)
    kana={}
    for l in open('words.tsv',encoding='utf-8').read().split('\n')[1:]:
        if '\t' in l:
            w,r=l.split('\t')
            if re.fullmatch('[a-z]+',w): kana[w]=list(r)
    return dict(cmu),kana
def prior(c,s): return -3.*abs(len(s)-(1 if c not in "aeiou'" else 1))-2
def best(a):
    w,p,T,soft=a; n,m=len(w),len(p); K=3; B=[[-1e9]*(m+1) for _ in range(n+1)]; B[0][0]=0; bk={}
    for i in range(n):
        for j in range(m+1):
            b=B[i][j]
            if b<-1e8: continue
            for k in range(min(K,m-j)+1):
                s=' '.join(p[j:j+k]); v=b+(T.get((w[i],s),-14) if T else prior(w[i],p[j:j+k])+random.random()*.5)
                if v>B[i+1][j+k]: B[i+1][j+k]=v; bk[i+1,j+k]=k
    if B[n][m]<-1e8: return None
    o=[];j=m
    for i in range(n,0,-1): k=bk[i,j]; o.append(' '.join(p[j-k:j])); j-=k
    return o[::-1],B[n][m]
def em(D,P,it=7):
    T=None
    for t in range(it):
        R=P.map(best,[(w,p,T,0) for w,p in D],chunksize=2000); C=collections.Counter(); S=collections.Counter()
        for (w,_),r in zip(D,R):
            if r:
                for c,s in zip(w,r[0]): C[c,s]+=1; S[c]+=1
        T={k:math.log((v-.5)/S[k[0]]) for k,v in C.items() if v>1 or t<2}; print(t,len(C),sum(r[1] for r in R if r)/len(D),flush=True)
    return R
if __name__=='__main__':
    cmu,kana=load(); print(len(cmu),len(kana)); out={}
    with Pool(4) as P:
        D=[(w,p) for w,ps in cmu.items() for p in ps]; R=em(D,P); best1={}
        for (w,p),r in zip(D,R):
            if r: best1.setdefault(w,[]).append((r[0],p))
        out['cmu']=best1; K=list(kana.items()); R=em(K,P,10); out['kana']={w:(r[0],p) for (w,p),r in zip(K,R) if r}
    json.dump(out,open('align.json','w')); print(len(out['cmu']),len(out['kana']))
    for w in['computer','through','google','knight','queue','extra']: print(w,out['cmu'].get(w),out['kana'].get(w))
    for k in out: C=collections.Counter(s for v in out[k].values() for r in (v if k=='cmu' else [v]) for s in r[0]); print(k,len(C),sum(v>=3 for v in C.values()),C.most_common(10))
