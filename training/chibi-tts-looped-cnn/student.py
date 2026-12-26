# chibi-tts-looped-cnn: chibi-tts の「声の設定値」をまねる小さな音声モデル。同じ層を何度も使い回す。
import torch,torch.nn as nn,torch.nn.functional as F
NH,NN=98,36; OUT=1+NH+NN          # logF0, 有声側フィルタ(80+16)+音量2, 雑音側フィルタ32+音量4
class Q(torch.autograd.Function):
    @staticmethod
    def forward(c,w,bits,dim):
        n=2**(bits-1)-0.5; s=(w.pow(2).mean(dim,keepdim=True).sqrt()*{2:1.0,3:.62,4:.36}[bits])+1e-8
        return torch.clamp(torch.floor(w/s)+.5,-n,n)*s
    @staticmethod
    def backward(c,g): return g,None,None
def q(w,b,dim=0): return Q.apply(w,b,dim) if b else w
def rn(x): return x*torch.rsqrt(x.pow(2).mean(-1,keepdim=True)+1.2e-7)
class Stack(nn.Module):
    def __init__(s,d,ex,blocks,loops,k=7):
        super().__init__(); r=torch.randn; P=nn.Parameter; s.d,s.loops,s.k=d,loops,k; h=int(d*ex)
        s.dw=nn.ParameterList([P(r(d,1,k)*.2) for _ in range(blocks)]); s.w1=nn.ParameterList([P(r(d,h)/d**.5) for _ in range(blocks)]); s.w2=nn.ParameterList([P(r(h,d)/h**.5*.3) for _ in range(blocks)])
        s.g=P(torch.ones(blocks*loops,d)); s.b=P(torch.zeros(blocks*loops,d))
    def forward(s,h,m,bits):
        i=0; W=[(q(a,4 if bits else 0,2),q(b,bits),q(c,bits)) for a,b,c in zip(s.dw,s.w1,s.w2)]; m=m[...,None]
        for l in range(s.loops):
            dl=2**(l%3)
            for a,b,c in W:
                r=(rn(h)*s.g[i]+s.b[i])*m; i+=1
                r=F.conv1d(r.transpose(1,2),a,padding=dl*(s.k//2),dilation=dl,groups=s.d).transpose(1,2); h=h+F.relu(r@b)@c
        return rn(h)
class Student(nn.Module):
    def __init__(s,c,vocab,voices,mean=None,std=None):
        super().__init__(); d=c['d']; r=torch.randn; P=nn.Parameter; s.c=c; s.bits=0
        s.tok=P(r(vocab,d)*.5); s.pit=P(r(4,d)*.3); s.v1=P(r(voices,d)*.1); s.v2=P(r(voices,d)*.1); s.pos=P(r(4,d)*.3)
        s.enc=Stack(d,c['ex'],c['eb'],c['el']); s.dec=Stack(d,c['ex'],c['db'],c['dl'])
        s.dur=P(torch.zeros(d,2)); s.durb=P(torch.tensor([1.5,0.])); s.out=P(r(d,OUT)/d**.5*.1); s.outb=P(torch.zeros(OUT))
        s.register_buffer('mean',torch.zeros(OUT) if mean is None else mean); s.register_buffer('std',torch.ones(OUT) if std is None else std)
    def B(s): return s.c['wbits'] if s.bits else 0
    def encode(s,ids,pit,mask,voice):
        e=4 if s.bits else 0; h=q(s.tok,e,1)[ids]+q(s.pit,e,1)[pit]+s.v1[voice][:,None]; h=s.enc(rn(h),mask,s.B()); return h,h@q(s.dur,e)+s.durb
    def decode(s,h,dur,mask,voice):
        L=dur.sum(1); T=int(L.max()); end=dur.cumsum(1); f=torch.arange(T,device=h.device)[None].expand(len(h),T).contiguous()
        ix=torch.searchsorted(end,f,right=True).clamp(max=dur.shape[1]-1); own=dur.gather(1,ix).clamp_min(1); off=(f-(end.gather(1,ix)-own)).float(); rel=(off+.5)/own
        x=torch.stack((rel,1-rel,torch.log1p(own.float())/4,torch.minimum(off,own-1-off).clamp(0,8)/8),-1)
        fm=f<L[:,None]; h=h.gather(1,ix[...,None].expand(-1,-1,h.shape[-1]))+x.to(h.dtype)@s.pos+s.v2[voice][:,None]
        h=s.dec(rn(h),fm,s.B()); return (h@q(s.out,4 if s.bits else 0)+s.outb)*s.std+s.mean,fm,L
    def size(s):
        """実ファイルの見積もり(バイト): 重みのビット数 + 列ごとの倍率16bit + その他16bit"""
        t=0
        for n,p in s.named_parameters():
            k=n.split('.')[-2] if n[-1].isdigit() and '.' in n else n
            if k in('w1','w2'): t+=p.numel()*s.c['wbits']/8+p.shape[1]*2
            elif k in('dw','tok','pit','out','dur'): t+=p.numel()/2+2*max(p.shape[0] if k in('dw','tok','pit') else p.shape[1],1)
            else: t+=p.numel()*2
        return int(t)+OUT*4
