# Kokoro-82M (Apache-2.0) に英語の文を読ませ、音・音素の長さ・声の高さをそろえて data_en.pt に保存する
import os; os.environ["HF_HUB_DISABLE_XET"]="1"
import torch,json,math,random,os,sys,time,re,numpy as np
from eng import *; from huggingface_hub import hf_hub_download as hf
from chibi_tts.data import continuous_pitch; from chibi_tts.losses import mel_filterbank
VO=['af_heart','am_michael']; SR,HOP=24000,256; WANT=float(os.environ.get('LEVEL','0.12'))
def features(w,filt,dev,fcpe):
    """波形 [S] (HOPの倍数) -> mel, 高さ, 有声, 大きさ"""
    T=len(w)//HOP; x=w.to(dev); S=torch.stft(x,1024,HOP,window=torch.hann_window(1024,device=dev),center=True,pad_mode='constant',return_complex=True)[:,:T]
    mel=torch.log((filt@S.abs().square()).clamp_min(1e-5)).T
    pad=torch.nn.functional.pad(x,(512,512)); rms=pad.unfold(0,1024,HOP)[:T].square().mean(-1).sqrt()
    import torchaudio.functional as AF
    a=AF.resample(x[None],SR,16000); f0=fcpe.infer(a[...,None],sr=16000,decoder_mode='local_argmax',threshold=.006,f0_min=50.,f0_max=1100.,interp_uv=False,output_interp_target_length=T).reshape(-1)[:T].float()
    v=(f0>0)&torch.isfinite(f0); lp=torch.where(v,torch.log(torch.where(v,f0,200.)/200),0.).cpu(); v=v.float().cpu(); return mel.cpu(),lp,v,((rms.clamp_min(1e-5).log()+4)/2).cpu()
def one(K,ref,r,g):
    S,P,ks,own=r; o=K(ks,ref[len(ks)-1],1.,return_output=True); a=o.audio.float()*g; pd=o.pred_dur.tolist(); assert len(pd)==len(own)+2,(len(pd),len(own))
    d=[0]*len(S); d[0]=pd[0]; d[-1]=pd[-1]
    for i,x in zip(own,pd[1:-1]): d[i]+=x
    d[-1]+=d[-2]; d[-2]=0   # 文末の無音は <eos> に寄せる (日本語側と同じ形)
    e=np.cumsum(d)*600; lead=e[0]; trail=d[-1]*600; c0=max(0,int(lead)-int(.15*SR)); c1=min(len(a),int(e[-2])+int(.25*SR)); a=a[c0:c1]
    b=np.minimum(np.round((e-c0)/HOP).astype(int),math.ceil(len(a)/HOP)); T=math.ceil(len(a)/HOP); b[-1]=T
    a=torch.nn.functional.pad(a,(0,T*HOP-len(a))); q=np.diff(np.concatenate([[0],b]))
    for i in range(1,len(q)-1):   # 音素は1フレーム以上
        if q[i]<1 and S[i] not in('<sp>','_','?','!'):
            j=max(range(max(1,i-3),min(len(q),i+4)),key=lambda k:q[k])
            if q[j]>1: q[j]-=1; q[i]+=1
    if q.min()<0 or q[0]<1 or q[-1]<1 or any(q[i]<1 for i,s in enumerate(S) if s.startswith('en_')) or T>900: return None
    return a.clamp(-.999,.999),q.tolist()
def main(n,out,dev,shard=0,of=1):
    from loguru import logger; logger.remove()
    from kk.model import KModel; import torchfcpe
    vocab=json.load(open(hf('hexgrad/Kokoro-82M','config.json')))['vocab']; K=KModel().to(dev).eval(); refs=[torch.load(hf('hexgrad/Kokoro-82M',f'voices/{v}.pt'),weights_only=True) for v in VO]; fc=torchfcpe.spawn_bundled_infer_model(device=dev); filt=mel_filterbank(SR,1024,80).to(dev)
    D=load_cmu('cmudict.dict'); L=sorted({l.strip() for l in open('sents.txt',encoding='utf-8') if l.strip()}); random.Random(0).shuffle(L); R=[]
    for l in L:
        if re.search(r'[A-Z]{2,}|["“”()]',l): continue
        r=frontend(l,D)
        if r and 3<=len(words(l))<=22 and len(r[2])<300 and all(c in vocab for c in r[2]): R.append((l,r))
    print('使える文',len(R),flush=True); (json.dump([(l,ids(r[0]),r[1]) for l,r in R],open('en_text.tmp','w')),os.replace('en_text.tmp','en_text.json')) if shard==0 else None; C=R[:12]; R=R[:n][shard::of]; n=len(R)
    G=[]
    with torch.no_grad():
        for v in range(2): G.append(WANT/np.mean([K(r[2],refs[v][len(r[2])-1]).square().mean().sqrt().item() for _,r in C]))
        print('音量の倍率',G,flush=True); I=[]; t0=time.time(); bad=0
        for k,(l,r) in enumerate(R[:n]):
            v=k%2; x=one(K,refs[v],r,G[v])
            if not x: bad+=1; continue
            w,d=x; mel,lp,vd,en=features(w,filt,dev,fc)
            pc,tr=continuous_pitch(lp,vd); vow=torch.repeat_interleave(torch.tensor([s[3:] in V or s=='en_ER' for s in r[0]]),torch.tensor(d)).float()
            I.append(dict(text=l,tokens=torch.tensor(ids(r[0])),stress=torch.tensor(r[1]),durations=torch.tensor(d),voice=2+v,wave=(w*32767).short(),mel=mel.half(),prosody=torch.stack((pc,torch.maximum(vd,vow),en),-1).float(),pitch_trusted=tr))
            if k%500==0: print(k,'/',n,f'{(time.time()-t0)/60:.1f}分 不良',bad,flush=True)
    torch.save(I,out+'.tmp'); os.replace(out+'.tmp',out); print('保存',len(I),'文',sum(len(i['mel']) for i in I)*HOP/SR/3600,'時間')
if __name__=='__main__': main(int(sys.argv[1]),f'data_en_{sys.argv[2]}.pt','cuda' if torch.cuda.is_available() else 'cpu',int(sys.argv[2]),int(sys.argv[3]))
