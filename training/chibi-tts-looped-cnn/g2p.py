"""つづり→発音の小さなモデルの学習。  python g2p.py 名前 歩数 '{"d": 176}'"""
import os,sys,json,math,time,random,collections,numpy as np,torch,torch.nn as nn,torch.nn.functional as F
from student import Stack,q,rn
DEV='cuda' if torch.cuda.is_available() else 'cpu'; A=json.load(open('align.json',encoding='utf-8')); OUT=os.environ.get('OUT','out'); os.makedirs(OUT,exist_ok=True); CH="_abcdefghijklmnopqrstuvwxyz'"
def vocab(L):
    C=collections.Counter(s for r in L for s in r); return [s for s,v in C.most_common() if v>=3]
rank={l.split()[0]:i for i,l in enumerate(open('freq_cc0.txt',encoding='utf-8'))}
rng=random.Random(5); W=sorted(A['cmu']); KW=sorted(A['kana'])
test=set(rng.sample([w for w in W if rank.get(w,10**9)>5000 and len(w)>2],3000)); ktest=set(json.load(open('ktest.json')))
VC=vocab([r[0] for w in W if w not in test for r in A['cmu'][w]]); VK=vocab([A['kana'][w][0] for w in KW if w not in ktest])
def enc(w): return [CH.index(c) for c in w]
def rows(L,V):
    I={s:i for i,s in enumerate(V)}; return [(enc(w),[I[s] for s in y]) for w,y in L if all(s in I for s in y)]
class Net(nn.Module):
    def __init__(s,d=144,ex=2.,blocks=2,loops=4):
        super().__init__(); s.cfg=dict(d=d,ex=ex,blocks=blocks,loops=loops); s.emb=nn.Parameter(torch.randn(len(CH),d)*.5); s.st=Stack(d,ex,blocks,loops); s.o1=nn.Parameter(torch.randn(d,len(VC))/d**.5*.3); s.o2=nn.Parameter(torch.randn(d,len(VK))/d**.5*.3); s.b1=nn.Parameter(torch.zeros(len(VC))); s.b2=nn.Parameter(torch.zeros(len(VK))); s.bits=0
    def forward(s,x):
        m=x>=0; h=q(s.emb,4 if s.bits else 0,1)[x.clamp_min(0)]*m[...,None]; h=s.st(rn(h)*m[...,None],m,s.bits); return h
    def cmu(s,h): return h@q(s.o1,s.bits)+s.b1
    def kana(s,h): return h@q(s.o2,s.bits)+s.b2
    def size(s): return sum(p.numel()*(2 if n[-2:] in('.0','.1') and 'dw' not in n or n in('o1','o2') else 4 if 'dw' in n or n=='emb' else 16)/8 for n,p in s.named_parameters())
def pad(L):
    n=max(len(a) for a in L)+2; x=torch.zeros(len(L),n,dtype=torch.long)-1
    for i,a in enumerate(L): x[i,0]=0; x[i,1:1+len(a)]=torch.tensor(a); x[i,1+len(a)]=0
    return x.to(DEV)
def tgt(L,n):
    y=torch.full((len(L),n),-100)
    for i,a in enumerate(L): y[i,1:1+len(a)]=torch.tensor(a)
    return y.to(DEV)
@torch.no_grad()
def predict(m,ws,kana=False):
    out=[]
    for a in range(0,len(ws),500):
        b=ws[a:a+500]; h=m(pad([enc(w) for w in b])); z=(m.kana if kana else m.cmu)(h).argmax(-1); V=VK if kana else VC
        out+=[' '.join(V[k] for k in z[i,1:1+len(w)].tolist() if V[k]).split() for i,w in enumerate(b)]
    return out
def ed(a,b):
    p=list(range(len(b)+1))
    for i,x in enumerate(a,1):
        c=[i]
        for j,y in enumerate(b,1): c.append(min(p[j]+1,c[-1]+1,p[j-1]+(x!=y)))
        p=c
    return p[-1]
ns=lambda p:[s.rstrip('012') for s in p]
def score(m):
    T=sorted(test); P=predict(m,T); R=[[r[1] for r in A['cmu'][w]] for w in T]; K=sorted(ktest); PK=predict(m,K,1)
    top=[w for w in sorted(A['cmu'],key=lambda w:rank.get(w,10**9)) if w in rank][:5000]; PT=predict(m,top)
    return dict(未知語=np.mean([p in r for p,r in zip(P,R)]),強勢抜き=np.mean([any(ns(p)==ns(x) for x in r) for p,r in zip(P,R)]),音素誤り=sum(min(ed(ns(p),ns(x)) for x in r) for p,r in zip(P,R))/sum(len(r[0]) for r in R),頻出5千=np.mean([any(ns(p)==ns(r[1]) for r in A['cmu'][w]) for p,w in zip(PT,top)]),かな未知=np.mean([p==A['kana'][w][1] for p,w in zip(PK,K)]),かな誤り=sum(ed(p,A['kana'][w][1]) for p,w in zip(PK,K))/sum(len(A['kana'][w][1]) for w in K))
if __name__=='__main__':
    name=OUT+'/'+sys.argv[1]; S=int(sys.argv[2]); kw=json.loads(sys.argv[3]) if len(sys.argv)>3 else {'d':176}
    if os.path.exists(name+'.done'): print(name,'は終わっています'); sys.exit()
    torch.manual_seed(0); m=Net(**kw).to(DEV); print('推定サイズ',m.size(),len(VC),len(VK),flush=True); r0=np.random.default_rng(0)
    tr=[(w,A['cmu'][w][0][0]) for w in W if w not in test]; w1=[w for w,y in tr if all(s in VC for s in y)]; R1=rows(tr,VC); R2w=[w for w in KW if w not in ktest and all(s in VK for s in A['kana'][w][0])]; R2=rows([(w,A['kana'][w][0]) for w in R2w],VK)
    f=np.array([1/(20+rank.get(w,60000))**.5 for w in w1]); f/=f.sum(); f=.6/len(w1)+.4*f; ln=np.array([len(a) for a,_ in R1]); opt=torch.optim.AdamW(m.parameters(),lr=3e-3,betas=(.9,.98),weight_decay=.01); ema=[p.detach().clone() for p in m.parameters()]; t0=time.time(); st=0; pool=[]; ck=name+'.ckpt'; every=max(1,S//8)
    if os.path.exists(ck): z=torch.load(ck,map_location=DEV,weights_only=True); m.load_state_dict(z['m']); opt.load_state_dict(z['o']); ema=z['e']; st=z['st']; r0=np.random.default_rng(st); print('再開',st,flush=True)
    s0=st
    while st<S:
        pr=st/S
        m.bits=2 if pr>.12 else 0
        for g in opt.param_groups: g['lr']=3e-3*min(1,(st+1)/300)*(.5+.5*math.cos(math.pi*pr))+1e-5
        if not pool: k=r0.choice(len(R1),256*32,p=f); k=k[np.argsort(ln[k])]; pool=[k[i*256:(i+1)*256] for i in r0.permutation(32)]
        a=[R1[i] for i in pool.pop()]; x=pad([v[0] for v in a]); l=F.cross_entropy(m.cmu(m(x)).flatten(0,1),tgt([v[1] for v in a],x.shape[1]).flatten(),label_smoothing=.03)
        b=[R2[i] for i in r0.integers(0,len(R2),64)]; x=pad([v[0] for v in b]); l2=F.cross_entropy(m.kana(m(x)).flatten(0,1),tgt([v[1] for v in b],x.shape[1]).flatten(),label_smoothing=.03)
        opt.zero_grad(); (l+.4*l2).backward(); nn.utils.clip_grad_norm_(m.parameters(),1.); opt.step(); st+=1; torch._foreach_lerp_(ema,[p.detach() for p in m.parameters()],1-min(.999,st/(st+100)))
        if st%every==0 and st<S:
            bk=[p.detach().clone() for p in m.parameters()]; b0=m.bits; m.bits=2
            for p,e in zip(m.parameters(),ema): p.data.copy_(e)
            el=(time.time()-t0)/60; print(f'{st}/{S}',round(el,1),'分 残り約',round(el/(st-s0)*(S-st)),'分',round(l.item(),3),round(l2.item(),3),{k:round(float(v)*100,1) for k,v in score(m).items()},flush=True); torch.save({'cfg':m.cfg,'sd':m.state_dict(),'VC':VC,'VK':VK},name+'.pt'); m.bits=b0
            for p,e in zip(m.parameters(),bk): p.data.copy_(e)
            torch.save(dict(m=m.state_dict(),o=opt.state_dict(),e=ema,st=st),ck+'.tmp'); os.replace(ck+'.tmp',ck)
    m.bits=2
    for p,e in zip(m.parameters(),ema): p.data.copy_(e)
    print('完了',{k:round(float(v)*100,1) for k,v in score(m).items()}); torch.save({'cfg':m.cfg,'sd':m.state_dict(),'VC':VC,'VK':VK},name+'.pt'); open(name+'.done','w').write('ok')
