"""Common VoiceのCC0文から英単語の頻度表を作る: python count_freq.py sents.txt freq_cc0.txt"""
import collections,re,sys
c=collections.Counter()
for l in open(sys.argv[1],encoding='utf-8'):
    c.update(re.findall(r"[a-z]+(?:'[a-z]+)*",l.lower().replace('’',"'")))
with open(sys.argv[2],'w',encoding='utf-8',newline='\n') as f:
    for w,n in sorted(c.items(),key=lambda x:(-x[1],x[0])): f.write(f'{w} {n}\n')
