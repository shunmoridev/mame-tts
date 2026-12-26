# 1) chibi-tts に英語と英語の声2人を足す(日本語は元の先生の音をその場で作って忘れないようにする)  2) 小さい生徒へ蒸留
import glob,torch,torch.nn as nn,torch.nn.functional as F,numpy as np,json,os,sys,time,math,random,wave,contextlib
from safetensors.torch import load_file
from chibi_tts import infer as I; from chibi_tts.config import Config; from chibi_tts.text import SYMBOLS,SYMBOL_TO_ID as SI
from chibi_tts.losses import TrainingSystem,Discriminators,WEIGHTS,accumulate_step,mel_filterbank; from chibi_tts.data import collate,BucketSampler
from chibi_tts.model import ChibiTTS; from eng import frontend,load_cmu,ids as toid
DEV='cuda' if torch.cuda.is_available() else 'cpu'; OUT=os.environ.get('OUT','out'); os.makedirs(OUT+'/wav',exist_ok=True)
AC=lambda: torch.autocast(DEV,torch.bfloat16,enabled=DEV=='cuda')
LIKE=dict(AA='a',AE='a',AH='a',AX='a',AO='o',AW='a',AY='a',EH='e',ER='a',EY='e',IH='i',IY='i',OW='o',OY='o',UH='u',UW='u',B='b',CH='ch',D='d',DH='z',F='f',G='g',HH='h',JH='j',K='k',L='r',M='m',N='n',NG='N',P='p',R='r',S='s',SH='sh',T='t',TH='s',V='v',W='w',Y='y',Z='z',ZH='j')
VOICES=['yamato','mio','heart','michael']
def log(*a):
    t=time.strftime('%H:%M:%S ')+' '.join(map(str,a)); print(t,flush=True); open(OUT+'/voice.log','a',encoding='utf-8').write(t+'\n')
def base():
    card=json.load(open('teacher/config.json')); names=Config.__dataclass_fields__; c={k:v for k,v in card.items() if k in names}; W=load_file('teacher/model.safetensors'); return c,W
def grow(W,nv):
    """元の重みを、英語の音素と声の分だけ広げる。新しい行は似た音・似た声から始める"""
    W=dict(W); t=W['tokens.weight']; n0=len(t); new=torch.stack([t[SI[LIKE[s[3:]]]] for s in SYMBOLS[n0:]]) if len(SYMBOLS)>n0 else t[:0]
    W['tokens.weight']=torch.cat((t,new+.15*t[8:].std()*torch.randn_like(new)))
    for k in('voices.weight','frame_voices.weight'): v=W[k]; W[k]=torch.cat((v,v[[1,0]]))[:nv]
    return W
def original():
    c,W=base(); m=ChibiTTS(Config.from_dict(c)); m.load_state_dict(grow(W,2)); return m.to(DEV).eval().requires_grad_(False)
def big(state=None):
    c,W=base(); m=ChibiTTS(Config.from_dict({**c,'voices':VOICES,'phase_noise':[1.2,0,0,0]})); m.load_state_dict(state or grow(W,4)); return m.to(DEV)
def load_tok(f): z=dict(np.load(f)); e=np.concatenate([[0],np.cumsum(z['n'].astype(np.int64))]); return [(z['i'][a:b].astype(np.int64),z['p'][a:b].astype(np.int64)) for a,b in zip(e,e[1:])]
def pad(L):
    W=max(len(a) for a,_ in L); x=np.zeros((2,len(L),W),np.int64)
    for r,(a,b) in enumerate(L): x[0,r,:len(a)]=a; x[1,r,:len(b)]=b
    return torch.from_numpy(x[0]).to(DEV),torch.from_numpy(x[1]).to(DEV),torch.tensor([len(a) for a,_ in L],device=DEV)
def rms_energy(w,T): p=F.pad(w[:,None],(512,512))[:,0].unfold(1,1024,256)[:,:T]; return (p.square().mean(-1).sqrt().clamp_min(1e-5).log()+4)/2
@torch.no_grad()
def jp_batch(t0,L,filt):
    i,p,n=pad(L); vo=torch.randint(0,2,(len(L),),device=DEV)
    with torch.inference_mode(): o=I.synthesize(t0,i,p,vo,n,phase_noise=(0.,0.),seed=random.randrange(10**9)); o={k:o[k].clone() for k in('durations','prosody','wave','frame_lengths','frame_mask')}
    T=o['frame_mask'].shape[1]; w=o['wave']; S=torch.stft(w,1024,256,window=torch.hann_window(1024,device=DEV),center=True,pad_mode='constant',return_complex=True)[...,:T]; mel=(filt@S.abs().square()).clamp_min(1e-5).log().transpose(1,2)
    v=(o['prosody'][...,1]>0).float()*o['frame_mask']; return dict(tokens=i,stress=p,durations=o['durations'],token_lengths=n,voices=vo,frame_lengths=o['frame_lengths'],wave=w,mel=mel,prosody=torch.stack((o['prosody'][...,0],v,rms_energy(w,T)*o['frame_mask']),-1),pitch_trusted=v)
def write(f,x):
    x=x.float().cpu(); x=(x/max(1.,float(x.abs().max())/.99)*32767).short().numpy()
    with wave.open(f,'wb') as w: w.setnchannels(1);w.setsampwidth(2);w.setframerate(24000);w.writeframes(x.tobytes())
TEST=["The quick brown fox jumps over the lazy dog.","Could you tell me how to get to the station?","I think small models are really interesting, because they run anywhere.","Thank you very much for your help today!","She sells sea shells by the sea shore.","Seventeen people were waiting outside the theater when it started to rain."]
def tests(): D=load_cmu('cmudict.dict'); return [(np.array(toid(r[0])),np.array(r[1])) for r in(frontend(t,D) for t in TEST)]
@torch.inference_mode()
def samples(m,tag,jv):
    L=tests()+jv[:3]; i,p,n=pad([x for x in L for _ in range(4)]); vo=torch.arange(4,device=DEV).repeat(len(L)); o=I.synthesize(m,i,p,vo,n)
    for k in range(len(i)): write(f'{OUT}/wav/{tag}_{"en" if k//4<len(TEST) else "jp"}{k//4}_{VOICES[k%4]}.wav',o['wave'][k,:o['samples'][k]])
def item(x): return {**{k:x[k] for k in('tokens','stress','durations','voice','pitch_trusted')},'prosody':x['prosody'].float(),'wave':x['wave'].float()/32767,'mel':x['mel'].float()}
def finetune(minutes,half,frames):
    f=OUT+'/big.pt'; en=[x for f in sorted(glob.glob('data_en_*.pt')) for x in torch.load(f,weights_only=True)]; va,en=en[:32],en[32:]; jp=load_tok('tok/tok_train.npz'); jv=load_tok('tok/tok_val.npz'); t0=original(); filt=mel_filterbank(24000,1024,80).to(DEV)
    s=TrainingSystem(big().config).to(DEV); s.model.load_state_dict(big().state_dict()); cr=Discriminators().to(DEV); op=torch.optim.AdamW(s.parameters(),lr=3e-4,betas=(.8,.99),weight_decay=.01); oc=torch.optim.AdamW(cr.parameters(),lr=3e-4,betas=(.8,.99),weight_decay=0.)
    rc=dict(learning_rate=3e-4,warmup=300,lr_half_life=half,grad_clip=10.,gan_start=1500,gan_ratio=.7,gan_ramp=1500,feature_matching=30.,gan_scale_max=2000.,crop_samples=8192,crops=2,teacher_hold=500,teacher_ramp=2000,teacher_final=0.,weights=WEIGHTS)
    sm=BucketSampler([len(x['mel']) for x in en],frames,24,1); sj=BucketSampler([int(len(a)*5) for a,_ in jp],frames,24,2); st=0; used=0.; ema=[p.detach().clone() for p in s.model.parameters()]
    if os.path.exists(OUT+'/big.ckpt'): z=torch.load(OUT+'/big.ckpt',map_location=DEV,weights_only=True); s.load_state_dict(z['s']); cr.load_state_dict(z['c']); op.load_state_dict(z['op']); oc.load_state_dict(z['oc']); st,used,ema=z['st'],z['used'],z['ema']; log('再開',st)
    b0=time.time(); last=time.time(); acc=[]
    def dump(final=False):
        m=big()
        for p,e in zip(m.parameters(),ema): p.data.copy_(e)
        m.eval(); torch.save({k:v.half().cpu() for k,v in m.state_dict().items()},f); samples(m,'big',jv); s.eval()
        with torch.no_grad(),AC(): _,r,_=s.objective(collate([item(x) for x in va],DEV),0.,WEIGHTS,random_phase=False); _,q,_=s.objective(jp_batch(t0,jv[:16],filt),0.,WEIGHTS,random_phase=False)
        s.train(); g=lambda r:{k:round(float(r[k]),3) for k in('mel','stft','duration','pitch_error_semitones','voicing_accuracy','duration_length_ratio')}; log(st,'歩 英語',g(r),'日本語',g(q))
    while used+(time.time()-b0)/60<minutes:
        parts=[collate([item(en[k]) for k in sm.next()],DEV),jp_batch(t0,[jp[k] for k in sj.next()],filt)]
        with AC(): r=accumulate_step(s,cr,op,oc,parts,st,rc)
        st+=1; acc.append(r['mel']); torch._foreach_lerp_(ema,[p.detach() for p in s.model.parameters()],1-min(.999,st/(st+20)))
        if st%200==0: log(st,'歩',round(used+(time.time()-b0)/60,1),'分 mel',round(float(np.mean(acc[-200:])),3),'GPUメモリ',round(torch.cuda.max_memory_allocated()/1e9,1) if DEV=='cuda' else '')
        if time.time()-last>600: dump(); torch.save(dict(s=s.state_dict(),c=cr.state_dict(),op=op.state_dict(),oc=oc.state_dict(),st=st,used=used+(time.time()-b0)/60,ema=ema),OUT+'/big.ckpt.tmp'); os.replace(OUT+'/big.ckpt.tmp',OUT+'/big.ckpt'); last=time.time()
    dump(); log('先生の学習を終了',st)
# ---- 蒸留 ----
def distill(name,steps,**kw):
    import student as SS; from student import Student,NH
    f=f'{OUT}/{name}.pt'
    if os.path.exists(f): return
    c={**dict(d=144,ex=2.,eb=2,el=2,db=2,dl=4,wbits=4,B=64,lr=2e-3,qat_at=.15),**kw,'steps':steps}; m=big({k:v.float() for k,v in torch.load(OUT+'/big.pt',weights_only=True).items()}).eval().requires_grad_(False)
    jp=load_tok('tok/tok_train.npz'); jv=load_tok('tok/tok_val.npz'); E=[(np.array(i),np.array(p)) for _,i,p in json.load(open('en_text.json')) if len(i)<=200]; ev,E=E[:64],E[64:]
    v=m.vocoder; wh=torch.cat((v.causal_lifter,v.anti_lifter,torch.full((2,),2**-.5,device=DEV))); wn=torch.cat((v.noise_lifter,torch.full((4,),.5,device=DEV))); phone=m.phone_tokens
    @torch.no_grad()
    def teach(L,vo):
        i,p,n=pad(L)
        with AC(): h,mask=I.encode(m,i,p,vo,n); raw=m.duration(h,mask).float(); d=I.durations(m,h,mask,i,1.); fr,fm,Ln=I.expand(m,h,d,mask,vo); ph,pr=I.prosody(m,fr,fm,i,d,1.); a=I.acoustic(m,ph,pr,fm)
        a=a.float(); return i,p,n,raw,d,torch.cat((pr[...,:1].float().clamp(-2,1.8),v.harmonic(a),v.noise(a)),-1),fm,mask
    rng=np.random.default_rng(0); P=torch.cat([(lambda r:r[5][r[6]])(teach([D[k] for k in rng.integers(0,len(D),32)],torch.arange(32,device=DEV)%q)) for D,q in((jp,2),(E,4)) for _ in range(3)])
    torch.manual_seed(0); s=Student(c,len(SYMBOLS),4,P.mean(0).cpu(),P.std(0).cpu()+1e-3).to(DEV); ps=list(s.parameters()); opt=torch.optim.AdamW([{'params':[p for p in ps if p.dim()>1],'weight_decay':.01},{'params':[p for p in ps if p.dim()<=1],'weight_decay':0.}],lr=c['lr'],betas=(.9,.98)); ema=[p.detach().clone() for p in ps]; st=0
    if os.path.exists(f+'.ckpt'): z=torch.load(f+'.ckpt',map_location=DEV,weights_only=True); s.load_state_dict(z['s']); opt.load_state_dict(z['o']); ema=z['e']; st=z['st']; log(name,'再開',st)
    log(name,'見積もり',s.size(),'byte')
    def loss(L,vo):
        i,p,n,raw,d,t,fm,mask=teach(L,vo)
        with AC(): h,dr=s.encode(i,p,mask,vo); o,_,_=s.decode(h,d,mask,vo)
        dr=dr.float(); need=mask&(d>0); r=lambda x,w: ((x*w).pow(2).sum(-1)*.5+(x[:,0]*w[0]).pow(2)*.5+1e-5).sqrt().mean(); e=(o.float()-t)[fm]
        return r(e[:,1:1+NH],wh),r(e[:,1+NH:],wn),e[:,0].abs().mean(),(dr[...,0]-raw[...,0])[need].abs().mean(),F.binary_cross_entropy_with_logits(dr[...,1][mask],torch.sigmoid(raw[...,1])[mask])
    def swap():
        for p,e in zip(ps,ema): t=p.data.clone(); p.data.copy_(e); e.copy_(t)
    @torch.no_grad()
    def check():
        s.bits=1; swap(); r={}
        for k,D,q in(('日本語',jv[:64],2),('英語',ev,4)): x=np.mean([[y.item() for y in loss(D[a:a+16],torch.arange(16,device=DEV)%q)] for a in range(0,64,16)],0); r[k]=f'有声{x[0]*8.686:.2f} 雑音{x[1]*8.686:.2f} 高さ{x[2]*1731:.0f} 長さ{x[3]:.3f}'
        swap(); return r
    pools={'j':[],'e':[]}; last=t0=time.time(); s0=st
    def nxt(k,D):
        if not pools[k]: x=rng.integers(0,len(D),c['B']//2*32); x=x[np.argsort([len(D[a][0]) for a in x])]; pools[k]=[x[j:j+c['B']//2] for j in rng.permutation(32)*(c['B']//2)]
        return [D[a] for a in pools[k].pop()]
    while st<steps:
        s.bits=1 if st>=steps*c['qat_at'] else 0
        for g in opt.param_groups: g['lr']=c['lr']*(min(1,(st+1)/1000)*(.5+.5*math.cos(math.pi*st/steps))+.005)
        opt.zero_grad(set_to_none=True)
        for k,D,q in(('j',jp,2),('e',E,4)):
            L=nxt(k,D); a,b,h,ld,lp=loss(L,torch.from_numpy(rng.integers(0,q,len(L))).to(DEV)); ((a+.7*b+6*h+ld+.3*lp)/2).backward()
        nn.utils.clip_grad_norm_(ps,1.); opt.step(); st+=1; torch._foreach_lerp_(ema,[p.detach() for p in ps],1-min(.9995,st/(st+100)))
        if st%max(1,min(5000,steps//2))==0 or st==steps: log(name,st,check(),f'残り約{(time.time()-t0)/(st-s0)*(steps-st)/60:.0f}分')
        if time.time()-last>400: torch.save(dict(s=s.state_dict(),o=opt.state_dict(),e=ema,st=st),f+'.ckpt.tmp'); os.replace(f+'.ckpt.tmp',f+'.ckpt'); last=time.time()
    r=check(); swap(); s.bits=1; torch.save({'cfg':c,'sd':{k:v.float().cpu() for k,v in s.state_dict().items()},'err':r},f); log(name,'完了',r)
if __name__=='__main__':
    a=json.loads(sys.argv[1]) if len(sys.argv)>1 else {}
    if not os.path.exists(OUT+'/big.done'): finetune(a.get('minutes',120),a.get('half',15000),a.get('frames',5000)); open(OUT+'/big.done','w').write('ok')
    for j in a.get('jobs',[dict(name='e144',steps=70000),dict(name='e176',steps=70000,d=176)]): distill(**j)
    log('すべて終了')
