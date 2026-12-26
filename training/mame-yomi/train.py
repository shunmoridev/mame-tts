# mame-yomi GPU学習。jobs.json の順に学習し、runs/ に結果を書く。通信はしない。
# 途中で閉じても、もう一度起動すれば最後の保存点から続きを行う。
import torch,torch.nn as nn,torch.nn.functional as F,numpy as np
import json,struct,zlib,hashlib,time,os,re,sys,math,traceback
HERE=os.path.dirname(os.path.abspath(__file__)); os.chdir(HERE); os.makedirs('runs',exist_ok=True)
DEVT='cuda' if torch.cuda.is_available() else 'cpu'
# ---- 設定は数値だけを受け付ける(名前も英数字のみ) ----
KEYS={'d':(32,512),'de':(8,256),'do':(4,128),'blocks':(1,6),'loops':(1,12),'steps':(1,2000000),'B':(1,4096),'lr':(1e-5,1e-1),'wd':(0,1),
      'mod_frac':(0,1),'wd_frac':(0,1),'qat_at':(0,1),'seed':(0,10**6),'acc_w':(0,10),'ebits':(2,4),'wbits':(2,4),'pbits':(2,4)}
BASE=dict(d=160,de=48,do=24,blocks=2,loops=3,steps=100000,B=384,lr=4e-3,wd=.01,mod_frac=.44,wd_frac=.16,qat_at=.1,seed=0,acc_w=0.,ebits=2,wbits=2,pbits=2)
def clean(j):
    c=dict(BASE); assert re.fullmatch(r'[A-Za-z0-9_-]{1,40}',str(j['name'])) and re.fullmatch(r'v[0-9]{1,3}',str(j.get('data','v1')))
    for k,v in j.items():
        if k in('name','data'): continue
        lo,hi=KEYS[k]; assert isinstance(v,(int,float)) and lo<=v<=hi,(k,v); c[k]=v
    c['name']=j['name']; c['data']=j.get('data','v1'); return c
def load_data(v):
    man=json.load(open('data/manifest.json'))[v]; buf=b''
    for f,h in man:
        assert re.fullmatch(r'v[0-9]+\.[0-9]{2}',f); b=open('data/'+f,'rb').read()
        assert hashlib.sha256(b).hexdigest()==h,'データが壊れています: '+f
        buf+=b
    n=struct.unpack_from('<I',buf)[0]; H=json.loads(buf[4:4+n]); p=4+n; k=struct.unpack_from('<I',buf,p)[0]; L=struct.unpack_from(f'<{k}I',buf,p+4); p+=4+4*k; o=[]
    for l in L: o.append(zlib.decompress(buf[p:p+l])); p+=l
    raw=b''.join(o); D={};p=0
    for name,dt,sh in H:
        t=np.dtype(dt); c=int(np.prod(sh)); b=np.frombuffer(raw,np.uint8,c*t.itemsize,p); p+=c*t.itemsize
        D[name]=(b.reshape(t.itemsize,-1).T.copy().reshape(-1).view(t) if t.itemsize>1 else b.view(t).copy()).reshape(sh)
    return D
class Q(torch.autograd.Function):
    @staticmethod
    def forward(c,w,bits,dim):
        n=2**(bits-1)-0.5; s=(w.pow(2).mean(dim,keepdim=True).sqrt()*{2:1.0,3:.62,4:.36}[bits])+1e-8
        return torch.clamp(torch.floor(w/s)+.5,-n,n)*s
    @staticmethod
    def backward(c,g): return g,None,None
def q(w,b,dim=1): return w if not b else Q.apply(w,b,dim)
def rn(x): return x*torch.rsqrt(x.pow(2).mean(-1,keepdim=True)+1.2e-7)
class Net(nn.Module):
    def __init__(s,V,NP,c,tabs):
        super().__init__(); d,de,do,ex,k=c['d'],c['de'],c['do'],2,7; s.d,s.loops=d,c['loops']; B=c['blocks']; P=nn.Parameter; r=torch.randn
        s.emb=P(r(V,de)*.5); s.up=P(r(de,d)/de**.5); s.dw=nn.ParameterList([P(r(d,1,k)*.2) for _ in range(B)])
        s.w1=nn.ParameterList([P(r(d,d*ex)/d**.5) for _ in range(B)]); s.w2=nn.ParameterList([P(r(d*ex,d)/(d*ex)**.5*.5) for _ in range(B)])
        s.g=P(torch.ones(B*s.loops,d)); s.b=P(torch.zeros(B*s.loops,d)); s.out=P(r(d,do)/d**.5); s.pe=P(r(NP,do)*.1); s.bias=P(torch.zeros(NP)); s.acc=P(r(d,9)/d**.5*.1) if c['acc_w'] else None; s.accb=P(torch.zeros(9)) if c['acc_w'] else None
        for n,t in tabs.items(): s.register_buffer(n,torch.as_tensor(t))
        s.bits={}
    def feats(s,x):
        B=s.bits; h=rn(F.embedding(x,q(s.emb,B.get('emb')))@q(s.up,B.get('w'),0)); i=0
        W=[(q(a,B.get('dw'),2),q(b,B.get('w'),0),q(c,B.get('w'),0)) for a,b,c in zip(s.dw,s.w1,s.w2)]
        for l in range(s.loops):
            for a,b,c in W:
                r=rn(h)*s.g[i]+s.b[i]; i+=1
                r=F.conv1d(r.transpose(1,2),a,padding=3,groups=s.d).transpose(1,2); h=h+F.relu(r@b)@c
        return rn(h)
    def logits(s,h,a):
        z=h@q(s.out,s.bits.get('w'),0); p=s.CP[a]; pe=q(s.pe,s.bits.get('pe'))
        l=(F.embedding(p,pe)*z[:,None,:]).sum(-1)+s.bias[p]
        return (l*(p>0)+s.PR[a]).masked_fill(~s.CM[a],-1e4)
def acc_loss(m,h,Z):   # Z: 句の始まり*8 + 下がる拍(0=なし,1..6)。-1は対象外
    s=(Z>=0).nonzero()[:,0]; o=h[s]@q(m.acc,m.bits.get('w'),0)+m.accb; z=Z[s]; return F.cross_entropy(o[:,:2],z//8)+F.cross_entropy(o[:,2:],z%8),(o[:,:2].argmax(1)!=z//8).float().mean(),(o[:,2:].argmax(1)!=z%8).float().mean()
def save(o,f): torch.save(o,f+'.tmp'); os.replace(f+'.tmp',f)
def run(c,D,cache):
    name=c['name']; out=f'runs/{name}.pt'; ck=f'runs/{name}.ckpt'; logf=open(f'runs/{name}.log','a',encoding='utf-8')
    def log(*a): s=' '.join(map(str,a)); print(s,flush=True); logf.write(s+'\n'); logf.flush()
    dev=torch.device(DEVT); torch.manual_seed(c['seed']); g=torch.Generator(device=dev); g.manual_seed(c['seed'])
    G=cache or {k:torch.from_numpy(D[k]).to(dev) for k in('mod_x','mod_y','az_x','az_y','wd_x','wd_y','dev_x','dev_y','amb_of',*(k for k in D if k.endswith('_z')))}; cache.update(G)
    m=Net(len(D['amb_of']),int(D['CP'].max())+1,c,dict(CP=D['CP'].astype(np.int64),CM=D['CM'],PR=D['PR'])).to(dev)
    bits=dict(emb=c['ebits'],w=c['wbits'],pe=c['pbits'],dw=4)
    np_=[(n,p) for n,p in m.named_parameters()]; nd=lambda n,p:p.dim()<=1 or n in('g','b')
    opt=torch.optim.AdamW([{'params':[p for n,p in np_ if not nd(n,p)],'weight_decay':c['wd']},{'params':[p for n,p in np_ if nd(n,p)],'weight_decay':0}],lr=c['lr'],betas=(.9,.98),fused=(DEVT=='cuda'))
    ema=[p.detach().clone() for _,p in np_]; st=0; T0=0.; S=int(c['steps']); qa=int(S*c['qat_at']); L=128; B=int(c['B'])
    if os.path.exists(ck):
        z=torch.load(ck,map_location=dev,weights_only=True)
        if z['cfg']==c: m.load_state_dict(z['sd']); opt.load_state_dict(z['opt']); ema=[e.to(dev) for e in z['ema']]; st=z['step']; T0=z['time']; g.manual_seed(c['seed']+st); log('再開',st)
    nm=round(B*c['mod_frac']); nw=round(B*c['wd_frac']); grp=[('mod',nm),('wd',nw),('az',B-nm-nw)]; ar=torch.arange(L,device=dev)
    amp=lambda: torch.autocast(DEVT,torch.bfloat16)
    def batch():
        X=[];Y=[];Z=[]
        for n,k in grp:
            if k<=0: continue
            o=torch.randint(0,len(G[n+'_x'])-L,(k,1),device=dev,generator=g)+ar; X.append(G[n+'_x'][o]);Y.append(G[n+'_y'][o]); Z+=[G[n+'_z'][o]] if c['acc_w'] else []
        return torch.cat(X).long(),torch.cat(Y).long(),torch.cat(Z).long().view(-1) if Z else None
    ar_=[]
    @torch.no_grad()
    def ev():
        N=len(G['dev_x'])//256*256; X=G['dev_x'][:N].long().view(-1,256); Y=G['dev_y'][:N].long(); A=G['amb_of'][X.view(-1)].long(); s=(Y>=0).nonzero()[:,0]; r=[]
        H=torch.cat([m.feats(x) for x in X.split(64)]).reshape(-1,m.d); h=H[s]
        if c['acc_w']: r[:]=[v.item() for v in acc_loss(m,H,G['dev_z'][:N].long())[1:]]
        ar_[:]=r; l=torch.cat([m.logits(a,b) for a,b in zip(h.split(20000),A[s].split(20000))])
        return 1-(l.argmax(1)==Y[s]).float().mean().item()
    def swap():
        for (n,p),e in zip(np_,ema): t=p.data.clone(); p.data.copy_(e); e.copy_(t)
    if st==0: log(json.dumps(c)); log('パラメータ',sum(p.numel() for _,p in np_),'装置',torch.cuda.get_device_name(0) if DEVT=='cuda' else 'cpu')
    t0=time.time(); run_=torch.zeros((),device=dev); every=max(1,min(5000,S//4)); lastck=time.time()
    while st<S:
        m.bits=bits if st>=qa else {}
        f=min(1,(st+1)/max(50,min(1000,S//30)))*(.5+.5*math.cos(math.pi*st/S))+.005
        for a in opt.param_groups: a['lr']=c['lr']*f
        X,Y,Z=batch(); y=Y.view(-1); s=(y>=0).nonzero()[:,0]
        with amp(): h=m.feats(X)
        loss=F.cross_entropy(m.logits(h.float().reshape(-1,m.d)[s],G['amb_of'][X.view(-1)[s]].long()),y[s])
        if Z is not None: loss=loss+c['acc_w']*acc_loss(m,h.float().reshape(-1,m.d),Z)[0]
        opt.zero_grad(set_to_none=True); loss.backward(); nn.utils.clip_grad_norm_(m.parameters(),1.); opt.step(); run_+=loss.detach(); st+=1
        k=min(.9995,st/(st+100)); torch._foreach_lerp_(ema,[p.detach() for _,p in np_],1-k)
        if st%every==0 or st==S:
            e1=ev(); m.bits=bits; swap(); e2=ev(); swap(); el=T0+time.time()-t0
            log(f'{st}/{S} loss {run_.item()/every:.4f} dev誤り {e1:.4f} 平均重み2bit {e2:.4f}'+(f' 句境界誤り {ar_[0]:.4f} 核誤り {ar_[1]:.4f}' if ar_ else '')+f' 経過 {el/60:.1f}分 残り約{el/st*(S-st)/60:.0f}分'); run_.zero_()
            if not math.isfinite(e1): raise RuntimeError('発散')
        if time.time()-lastck>300: save({'cfg':c,'sd':m.state_dict(),'opt':opt.state_dict(),'ema':ema,'step':st,'time':T0+time.time()-t0},ck); lastck=time.time()
    m.bits=bits; e1=ev(); a={n:p.detach().float().cpu().clone() for n,p in np_}; swap(); e2=ev(); b={n:p.detach().float().cpu().clone() for n,p in np_}
    save({'cfg':c,'sd':a,'ema':b,'err':[e1,e2,*ar_]},out); log('完了',e1,e2); logf.close()
def main():
    print('mame-yomi の学習を始めます。装置:',torch.cuda.get_device_name(0) if DEVT=='cuda' else 'CPU');
    if DEVT=='cuda': torch.backends.cuda.matmul.allow_tf32=True; torch.backends.cudnn.benchmark=True
    elif '--cpu' not in sys.argv: print('CUDAが使えません。'); sys.exit(3)
    cv=None;D=None;cache={};bad=set()
    while 1:   # 1本終わるごとに jobs.json を読み直す。残りがなければ終了
        J=[clean(j) for j in json.load(open('jobs.json',encoding='utf-8'))]; J=[j for j in J if not os.path.exists(f"runs/{j['name']}.pt") and j['name'] not in bad]
        if not J: break
        c=J[0]; print(f"\n=== {c['name']} (残り{len(J)}本) ===",flush=True)
        try:
            if c['data']!=cv: cache={}; D=load_data(c['data']); cv=c['data']
            run(c,D,cache)
        except KeyboardInterrupt: raise
        except Exception:
            bad.add(c['name']); t=traceback.format_exc(); print(t); open(f"runs/{c['name']}.error.txt",'w',encoding='utf-8').write(t)
        if DEVT=='cuda': torch.cuda.empty_cache()
    if bad: print('\n失敗した学習があります:',', '.join(sorted(bad)),'(理由は runs/ の .error.txt)'); sys.exit(1)
    print('\n予定した学習はすべて終わりました。この窓は閉じてかまいません。')
if __name__=='__main__': main()
