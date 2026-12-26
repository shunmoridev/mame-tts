"""発音モデル(.pt) + 例外表 -> english.bin。  python pack_en.py out/g176cc0.pt 8000 ../../models/english.bin"""
import sys,json,struct,numpy as np,torch
import g2p as G
from student import q
def bits(v,k): v=np.asarray(v,np.uint8).ravel(); return np.packbits(((v[:,None]>>np.arange(k))&1).astype(np.uint8).ravel(),bitorder='little').tobytes()
def main(f,top,out):
    G.DEV='cpu'   # g2p.pad() は GPU があれば GPU に置くので、モデルのある CPU にそろえる
    z=torch.load(f,weights_only=True,map_location='cpu'); G.VC,G.VK=z['VC'],z['VK']; m=G.Net(**z['cfg']); m.load_state_dict(z['sd']); m.bits=2; H={'cfg':z['cfg'],'t':[],'VC':z['VC'],'VK':z['VK']}; body=b''; new={}
    for n,p in m.state_dict().items():
        p=p.float(); ax,b=(0,2) if ('w1' in n or 'w2' in n or n in('o1','o2')) else (2,4) if 'dw' in n else (1,4) if n=='emb' else (None,16)
        if b==16: v=p.numpy().astype(np.float16); d=v.tobytes(); new[n]=torch.from_numpy(v.astype(np.float32))
        else: sc=p.pow(2).mean(ax,keepdim=True).sqrt()*{2:1.,4:.36}[b]+1e-8; k=2**(b-1); i=(torch.floor(p/sc)+k).clamp(0,2*k-1); s=sc.numpy().astype(np.float16); d=s.tobytes()+bits(i,b); new[n]=(i-k+.5)*torch.from_numpy(s.astype(np.float32))
        H['t'].append([n,list(p.shape),b,ax or 0]); body+=d
    m.load_state_dict(new); m.bits=0
    A=G.A; rank=G.rank
    def raw(ws,kana):
        o=[]
        with torch.no_grad():
            for a in range(0,len(ws),500):
                b=ws[a:a+500]; h=m(G.pad([G.enc(w) for w in b])); zz=(m.kana if kana else m.cmu)(h).argmax(-1); o+=[zz[i,1:1+len(w)].tolist() for i,w in enumerate(b)]
        return o
    def table(ws,gold,V,kana,same):
        I={s:i for i,s in enumerate(V)}; W=[];L=b'';E=[];miss=0
        for w,p in zip(ws,raw(ws,kana)):
            if same(w,' '.join(V[c] for c in p if V[c]).split()): continue
            g=gold(w)
            if any(s not in I for s in g): miss+=1; continue
            W.append((w,[(j,I[s]) for j,(s,c) in enumerate(zip(g,p)) if I[s]!=c]))
        W.sort(); pre=[];rest='';cnt=[];pos=[];cl=[];last=''
        for w,e in W:
            k=0
            while k<min(len(w),len(last),15) and w[k]==last[k]: k+=1
            pre.append(k); rest+=w[k:]+'\n'; last=w; cnt.append(len(e))
            for j,c in e: pos.append(j); cl.append(c)
        return W,miss,[bytes(pre),rest.encode(),bytes(cnt),bytes(pos),bytes(cl)]
    ns=G.ns; freq=[w for w in sorted((w for w in A['cmu'] if w in rank),key=rank.get)][:top]
    T1=table(freq,lambda w:A['cmu'][w][0][0],m and z['VC'],0,lambda w,p:any(p==r[1] for r in A['cmu'][w][:1]))
    T2=table(sorted(A['kana']),lambda w:A['kana'][w][0],z['VK'],1,lambda w,p:p==A['kana'][w][1])
    H['x']=[[len(b) for b in T[2]] for T in(T1,T2)]; ex=b''.join(b''.join(T[2]) for T in(T1,T2)); h=json.dumps(H,separators=(',',':'),ensure_ascii=False).encode()
    F=struct.pack('<I',len(h))+h+body+ex; open(out,'wb').write(F)
    print('重み',len(body),'例外 英',len(T1[0]),'語 かな',len(T2[0]),'語',len(ex),'B 書けない',T1[1],T2[1],'合計',len(F))
if __name__=='__main__': main(sys.argv[1],int(sys.argv[2]),sys.argv[3])
