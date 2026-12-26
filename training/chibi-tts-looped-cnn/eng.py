"""英語の文 -> 記号列(学生・先生用)と、Kokoro に渡す発音記号。辞書にない語があれば None"""
import re
from chibi_tts.text import SYMBOL_TO_ID
V={'AA':'ɑ','AE':'æ','AH':'ʌ','AX':'ə','AO':'ɔ','AW':'W','AY':'I','EH':'ɛ','EY':'A','IH':'ɪ','IY':'i','OW':'O','OY':'Y','UH':'ʊ','UW':'u'}
C={'B':'b','CH':'ʧ','D':'d','DH':'ð','F':'f','G':'ɡ','HH':'h','JH':'ʤ','K':'k','L':'l','M':'m','N':'n','NG':'ŋ','P':'p','R':'ɹ','S':'s','SH':'ʃ','T':'t','TH':'θ','V':'v','W':'w','Y':'j','Z':'z','ZH':'ʒ'}
# 文の中で弱く読む語 (強勢なし)
WEAK={k:v.split() for k,v in {'a':'AX0','an':'AX0 N','the':'DH AX0','and':'AE0 N D','of':'AX0 V','to':'T UH0','in':'IH0 N','for':'F ER0','at':'AE0 T','as':'AE0 Z','is':'IH0 Z','was':'W AX0 Z','are':'AA0 R','were':'W ER0','be':'B IY0','been':'B IH0 N','that':'DH AE0 T','it':'IH0 T','he':'HH IY0','she':'SH IY0','we':'W IY0','you':'Y UW0','i':'AY0','they':'DH EY0','his':'HH IH0 Z','her':'HH ER0','him':'HH IH0 M','them':'DH AX0 M','my':'M AY0','your':'Y AO0 R','our':'AW0 ER0','their':'DH EH0 R','its':'IH0 T S','from':'F R AX0 M','with':'W IH0 DH','on':'AA0 N','by':'B AY0','or':'AO0 R','but':'B AX0 T','had':'HH AE0 D','has':'HH AE0 Z','have':'HH AE0 V','can':'K AE0 N','could':'K UH0 D','would':'W UH0 D','should':'SH UH0 D','will':'W IH0 L','do':'D UW0','does':'D AX0 Z','if':'IH0 F','than':'DH AE0 N','me':'M IY0','us':'AX0 S'}.items()}
VOWEL='AEIOU'
def load_cmu(f):
    D={}
    for l in open(f,encoding='utf-8'):
        w,*p=l.split('#')[0].split()
        if '(' not in w: D[w]=[('AX0' if x=='AH0' else x) for x in p]
    return D
ONES='zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen'.split(); TENS='_ _ twenty thirty forty fifty sixty seventy eighty ninety'.split()
def number(n):
    if n<20: return [ONES[n]]
    if n<100: return [TENS[n//10]]+([ONES[n%10]] if n%10 else [])
    if n<1000: return [ONES[n//100],'hundred']+(number(n%100) if n%100 else [])
    for u,k in((10**9,'billion'),(10**6,'million'),(1000,'thousand')):
        if n>=u: return number(n//u)+[k]+(number(n%u) if n%u else [])
def words(t):
    """-> [(語, 後ろの区切り)] 区切りは '' ',' '.' '?' '!'"""
    t=t.replace('’',"'").replace('‘',"'").lower(); t=re.sub(r'(\d),(?=\d{3})',r'\1',t)
    t=re.sub(r'\d+',lambda m:' '+(' '.join(number(int(m[0]))) if len(m[0])<11 else ' '.join(ONES[int(c)] for c in m[0]))+' ',t); o=[]
    for m in re.finditer(r"[a-z]+(?:'[a-z]+)*|[,;:—–.?!…()]",t):
        x=m[0]
        if x[0].isalpha(): o.append([x,''])
        elif o:
            k={'?':'?','!':'!','.':'.','…':'.'}.get(x,','); o[-1][1]=max(o[-1][1],k,key=['',',','.','!','?'].index)
    return o
def frontend(t,D):
    """-> (記号名の列, 強さの列, Kokoro文字列, Kokoroの文字ごとの所属先)"""
    W=words(t)
    if not W: return None
    if W[-1][1] in('',','): W[-1][1]='.'
    S=['<bos>'];P=[0];K='';own=[]
    def put(sym,st,k): S.append(sym);P.append(st);own.extend([len(S)-1]*len(k));return k
    for i,(w,sep) in enumerate(W):
        last=i==len(W)-1; p=WEAK.get(w) if not(sep or last) else None; p=p or D.get(w)
        if not p: return None
        for j,x in enumerate(p):
            b,st=(x[:-1],int(x[-1])) if x[-1].isdigit() else (x,None); nx=p[j+1] if j+1<len(p) else None
            if st is None:
                prev=p[j-1] if j else ''
                k='T' if x=='T' and prev[-1:].isdigit() and nx and nx[-1:]=='0' else C[x]; K+=put('en_'+x,1,k)
            else:
                mk={0:'',1:'ˈ',2:'ˌ'}[st]
                k=('ɜɹ' if st else 'əɹ') if b=='ER' else V[b]
                if b=='AX' and j and nx in('L','N') and j+2==len(p): k='ᵊ'
                K+=put('en_'+b,{0:1,2:2,1:3}[st],mk+k)
        if last: K+=put({'?':'?','!':'!'}.get(sep,'_'),0,sep if sep!=',' else '.')
        elif sep: K+=put('_',0,(sep if sep!='.' else '.')+' ')
        else: K+=put('<sp>',0,' ')
    S.append('<eos>');P.append(0); return S,P,K,own
def ids(S): return [SYMBOL_TO_ID[s] for s in S]
