// 「調声」タブ。アクセント、イントネーション、長さを切り替えて直す
import {ctx,on,saveFile,send,sound,toInt,wav} from './common.js';
import {arrive,fresh,Later,touch} from './rev.js';
import {usable} from './saved.js';

const $=i=>document.getElementById('tune-'+i),KEY='mame-tts-tune',W1=52,ST=Math.LN2/12,NS='http://www.w3.org/2000/svg',copy=x=>JSON.parse(JSON.stringify(x));
const el=(t,c,x)=>{const e=document.createElement(t);if(c)e.className=c;if(x!=null)e.textContent=x;if(t==='button')e.type='button';return e};
const HZ=[[70,320],[160,740],[80,420],[48,260]],OPT={speed:1,shift:0,range:1},FMT={speed:v=>v.toFixed(2)+'倍',shift:v=>(v>0?'+':'')+v+'半音',range:v=>v.toFixed(1)+'倍'};
let S=[],cur=0,tab=0,more=false,cols=[],id=0,play=null,raf=0,next=-1,drag=null,undo=[],redo=[],asks={},askN=0,last='',from=null,only=false;
const say=t=>$('msg').textContent=t,post=d=>send('tune',d);
const ask=(i,first)=>{const s=S[i];post({id,i,rev:touch(s),first:first?1:0,s:s.s,voice:+$('voice').value,speed:s.o.speed,shift:s.o.shift*ST,range:s.o.range})};
const forget=()=>{try{localStorage.removeItem(KEY)}catch{}},first=()=>$('t').value===$('t').defaultValue&&$('voice').value==='0'&&$('live').checked&&!tab&&!edited();
const keep=()=>{if(first())return forget();try{localStorage.setItem(KEY,JSON.stringify({text:$('t').value,last,voice:$('voice').value,live:$('live').checked,cur,tab,S:S.map(({s,s0,o,o0})=>({s,s0,o,o0}))}))}catch{}};
// ---- 画面。アクセント、イントネーション、長さを切り替えて直す ----
const range=()=>HZ[+$('voice').value].map(h=>Math.log(h/200)),hz=v=>Math.round(200*Math.exp(v))+'Hz',ms=v=>Math.round(v*1000)+'ミリ秒';
const HOW=['スライダーを左右に動かすか、文字を押すと、声が下がる場所が変わります。上の段が高い音、下の段が低い音です。','スライダーを上下に動かすと、その音の高さが変わります。','スライダーを上下に動かすと、その音の長さが変わります。左の薄い方が子音、右の濃い方が母音です。'];
const isHigh=(p,j)=>{const L=p.moras.length,n=p.accent;return L===1||(n===1?j===0:j>0&&(!n||j<n||n===L))};
const btn=(t,f,off,name)=>{const b=el('button','',t);b.onclick=f;b.disabled=!!off;if(name)b.ariaLabel=name;return b};
/** 縦の棒。o: {get, set, clear, edited, lo, hi, step, fmt, name, pale} */
function bar(o){const t=el('div','bar'+(o.pale?' pale':'')),f=el('i','fill'),v=el('span','tip');t.tabIndex=0;t.setAttribute('role','slider');t.ariaOrientation='vertical';t.ariaLabel=o.name;t.append(f);
 const show=()=>{const x=o.get(),r=Math.min(1,Math.max(0,(x-o.lo)/(o.hi-o.lo)));f.style.height=8+r*92+'%';v.style.bottom=8+r*92+'%';v.textContent=t.ariaValueText=o.fmt(x);t.ariaValueMin=0;t.ariaValueMax=100;t.ariaValueNow=Math.round(r*100);t.classList.toggle('ed',o.edited())};show();
 let d=null;const lim=x=>Math.min(o.hi,Math.max(o.lo,x));
 t.onpointerdown=e=>{if(e.button)return;d={y:e.clientY,x:lim(o.get()),b:snap(),moved:false};t.setPointerCapture(e.pointerId);t.append(v)};
 t.onpointermove=e=>{if(!d||(!d.moved&&Math.abs(e.clientY-d.y)<3))return;d.moved=drag=true;o.set(lim(d.x+(d.y-e.clientY)/(t.clientHeight*.92)*(o.hi-o.lo)));show()};
 const end=ok=>{if(!d)return;const q=d;d=null;drag=null;v.remove();if(!q.moved)return;if(ok)commit(q.b);else{put(q.b);draw()}};t.onpointerup=()=>end(true);t.onpointercancel=()=>end(false);
 t.ondblclick=()=>edit(o.clear);
 t.onkeydown=e=>{const k={ArrowUp:1,ArrowRight:1,ArrowDown:-1,ArrowLeft:-1}[e.key];if(e.key==='Delete'||e.key==='Backspace'){e.preventDefault();return edit(o.clear)}if(!k)return;e.preventDefault();typed(()=>{o.set(lim(o.get()+k*o.step));show()})};
 return t}
const pitchBar=(m,f)=>{const[lo,hi]=range();return bar({lo,hi,step:ST/2,get:()=>f.f+m.pitch*ST,set:v=>m.pitch=Math.round((v-f.f)/ST*10)/10,clear:()=>m.pitch=0,edited:()=>!!m.pitch,fmt:hz,name:m.text+'の高さ'})};
const lenBar=(m,f,k)=>{const a=Math.max(.011,f.l[k]),two=m.lengths.length>1;return bar({lo:.011,hi:.4,step:.01,get:()=>f.l[k]*m.lengths[k],set:v=>m.lengths[k]=v/a,clear:()=>m.lengths[k]=1,edited:()=>m.lengths[k]!==1,fmt:ms,name:m.text+(two?k?'の母音の長さ':'の子音の長さ':'の長さ'),pale:two&&!k})};
const gapBar=(p,g,sec)=>bar({lo:.02,hi:1.2,step:.02,get:()=>sec*p.pauseLength,set:v=>p.pauseLength=v/Math.max(.011,sec),clear:()=>p.pauseLength=1,edited:()=>p.pauseLength!==1,fmt:ms,name:'間の長さ',pale:true});
function draw(){const s=S[cur],st=$('stage');$('ed').hidden=!s;if(!s)return;const P=s.s.phrases,en=!!s.s.en,T=en&&!tab?1:tab;
 for(const k in FMT){$(k).value=s.o[k];$(k+'v').textContent=FMT[k](s.o[k])}
 $('undo').disabled=!undo.length;$('redo').disabled=!redo.length;$('reset').disabled=JSON.stringify([s.s,s.o])===JSON.stringify([s.s0,s.o0]);
 [0,1,2].forEach(i=>$('tab'+i).ariaSelected=String(i===T));$('tab0').disabled=en;$('how').textContent=en&&T===1?HOW[1]+'英語の文では、アクセントは変えられません。':HOW[T];
 $('more').parentNode.hidden=T===2||en;$('more').checked=more;$('moret').textContent=T?'息だけの音も直す':'読みと区切りも直す';
 const SEL='[tabindex],button,input',had=st.contains(document.activeElement)?[...st.querySelectorAll(SEL)].indexOf(document.activeElement):-1,out=[];cols=[];let n=0;
 P.forEach((p,g)=>{const e=el('div','ph'),c=el('div','cols');if(!T)knobs(e,p);
  p.moras.forEach((m,j)=>{const f=s.info?.[n++],d=el('div','c');cols.push(d);
   if(!T){const b=el('button','tile '+(isHigh(p,j)?'hi':'lo'),m.text),last=j===p.moras.length-1;b.ariaLabel=last?'声を下げない':m.text+'の後で声を下げる';b.onclick=()=>edit(()=>p.accent=last?0:j+1);if(p.accent===j+1&&!last)d.classList.add('dr');d.append(b)}
   else{const w=el('div','bars');if(f)w.append(...T===1?f.on?[pitchBar(m,f)]:[el('div','none')]:m.lengths.map((_,k)=>lenBar(m,f,k)));d.append(w,el('div','k'+(T===1&&f&&!f.on?' off':''),m.text));
    if(T===1&&more&&!en)d.append(f?.can?btn(f.whisper?'声を出す':'息だけ',()=>edit(()=>m.devoiced=!f.whisper),false,m.text+(f.whisper?'を声のある音にする':'を息だけの音にする')):el('span'))}
   c.append(d)});
  e.append(c);if(!T&&more)tools(e,p,g,P,s);out.push(e);
  if(g<P.length-1){const d=el('div','sep');if(p.pause){d.classList.add('has');if(T===2&&s.gaps?.[g]!=null){const w=el('div','bars');w.append(gapBar(p,g,s.gaps[g]));d.append(w,el('div','k','間'))}else d.append(el('div','k','間'))}
   if(!T&&more){const j=el('div','join');j.append(btn('つなぐ',()=>edit(()=>{const h=P[g+1],L=p.moras.length;p.accent=p.accent&&(p.accent<L||!h.accent)?p.accent:h.accent?h.accent+L:0;p.moras.push(...h.moras);p.pause=h.pause;p.pauseLength=h.pauseLength;P.splice(g+1,1);s.gaps=null})),btn(p.pause?'間を消す':'間を入れる',()=>edit(()=>{p.pause=!p.pause;p.pauseLength=1})));d.append(j)}out.push(d)}});
 st.className='t'+T+(en?' en':'');st.replaceChildren(...out);if(had>=0)st.querySelectorAll(SEL)[had]?.focus({preventScroll:true});paint()}
function knobs(e,p){const L=p.moras.length,r=el('input');r.type='range';r.min=1;r.max=L;r.step=1;r.value=p.accent||L;r.disabled=L<2;r.style.width=(L-1)*W1+24+'px';r.ariaLabel=p.moras.map(m=>m.text).join('')+'の、声が下がる場所';let b=null;
 r.oninput=()=>{b??=snap();drag=true;const v=+r.value;p.accent=v===L?0:v;e.querySelectorAll('.c').forEach((c,j)=>{c.classList.toggle('dr',p.accent===j+1);c.firstChild.className='tile '+(isHigh(p,j)?'hi':'lo')})};
 r.onchange=()=>{drag=null;if(b){const q=b;b=null;commit(q)}};e.append(r)}
function tools(e,p,g,P,s){const r=el('div','cut');p.moras.slice(1).forEach((_,j)=>r.append(btn('分ける',()=>edit(()=>{const n=j+1,h={accent:p.accent>n?p.accent-n:0,pause:p.pause,pauseLength:p.pauseLength,moras:p.moras.slice(n)};if(p.accent>n)p.accent=0;p.moras=p.moras.slice(0,n);p.pause=false;p.pauseLength=1;P.splice(g+1,0,h);s.gaps=null}),false,`${p.moras[j].text}と${p.moras[j+1].text}の間で分ける`)));
 const y=btn('読みを直す',()=>{const kana=p.moras.map(m=>m.text).join(''),i=el('input');i.id='tune-reading';i.value=kana;i.ariaLabel='読み（かな）';let done=false;const end=ok=>{if(done)return;done=true;if(ok)fix(p,i.value,kana);else draw()};i.onkeydown=k=>{if(k.isComposing)return;if(k.key==='Enter')end(true);if(k.key==='Escape')end(false)};i.onblur=()=>end(true);y.replaceWith(i);i.focus();i.select()});e.append(r,y)}
async function fix(p,v,old){const k=v.normalize('NFKC').trim().replace(/[ぁ-ゖ]/g,c=>String.fromCharCode(c.charCodeAt(0)+96)),n=++askN,c=cur;if(!k||k===old)return draw();const m=await new Promise(r=>{asks[n]=r;post({id,kana:k,ask:n})});if(c!==cur||!S[cur]?.s.phrases.includes(p))return;draw();if(!m)return say('読みは、ひらがなかカタカナで入れてください。伸ばす音は「ー」です。');edit(()=>{if(p.accent>=m.length)p.accent=0;p.moras=m;S[cur].info=null})}
[0,1,2].forEach(i=>$('tab'+i).onclick=()=>{tab=i;draw();$('view').scrollLeft=0;keep()});$('more').onchange=()=>{more=$('more').checked;draw()};
// ---- 編集の記録 ----
const snap=()=>({i:cur,v:JSON.stringify([S[cur].s,S[cur].o])});
const put=h=>{const s=S[h.i];[s.s,s.o]=JSON.parse(h.v)};
const again=(i,sound)=>{keep();S[i].say=sound&&$('live').checked;ask(i,true);draw()};
const commit=b=>{if(b.v===snap().v)return draw();restored=false;undo.push(b);if(undo.length>200)undo.shift();redo=[];audio();next=-1;again(cur,true)};
const edit=f=>{const b=snap();f();commit(b)};
let kb=null,kt=0;const settle=()=>{clearTimeout(kt);const b=kb;kb=null;if(b&&b.i===cur)commit(b)},typed=f=>{kb??=snap();f();clearTimeout(kt);kt=setTimeout(settle,350)};
const step=(a,b)=>{const h=a.pop();if(!h)return;halt();cur=h.i;b.push(snap());put(h);S[cur].info=S[cur].gaps=null;audio();list();again(cur,true)};
$('undo').onclick=()=>step(undo,redo);$('redo').onclick=()=>step(redo,undo);
addEventListener('keydown',e=>{if($('t').closest('[hidden]')||!(e.ctrlKey||e.metaKey)||e.target.tagName==='TEXTAREA'||e.target.id==='tune-reading')return;const k=e.key.toLowerCase();if(k==='z'){e.preventDefault();e.shiftKey?step(redo,undo):step(undo,redo)}else if(k==='y'){e.preventDefault();step(redo,undo)}});
$('reset').onclick=()=>edit(()=>{const s=S[cur];s.s=copy(s.s0);s.o={...s.o0};s.info=s.gaps=null});
{let b=null;for(const k in FMT){$(k).oninput=()=>{b??=snap();S[cur].o[k]=+$(k).value;$(k+'v').textContent=FMT[k](S[cur].o[k])};$(k).onchange=()=>{if(b){const q=b;b=null;commit(q)}}}}
// ---- 再生 ----
const paint=()=>{const on=play&&play.i===cur,t=on?ctx.currentTime-play.t:-1,I=S[cur]?.info;cols.forEach((e,i)=>{const f=I?.[i],h=!!(on&&f&&t>=f.t0&&t<f.t1);if(h&&!drag&&!e.classList.contains('now')){const v=$('view'),x=e.getBoundingClientRect(),b=v.getBoundingClientRect();if(x.right>b.right||x.left<b.left)v.scrollLeft+=x.left-b.left-20}e.classList.toggle('now',h)})};
const tick=()=>{paint();if(play)raf=requestAnimationFrame(tick)};
const icon=()=>{$('play').textContent=play?'止める':'再生';$('go').textContent=play||next>=0?'止める':'読み上げる'};
const halt=()=>{if(play){play.n.onended=null;try{play.n.stop()}catch{}play=null}cancelAnimationFrame(raf);paint();icon()};
const start=(i,chain)=>{halt();if(chain)show(i);const n=ctx.createBufferSource();n.buffer=S[i].b;n.connect(ctx.destination);play={i,n,t:ctx.currentTime+(ctx.outputLatency||0)};n.onended=()=>{play=null;if(chain&&i+1<S.length){if(fresh(S[i+1]))return start(i+1,true);next=i+1}paint();icon()};n.start();icon();tick()};
const audio=sound;
const show=i=>{if(cur!==i){cur=i;draw();$('view').scrollLeft=0}list()};
const list=()=>$('list').replaceChildren(...S.length>1?S.map((s,i)=>{const b=el('button','s',s.s.text);b.ariaCurrent=String(i===cur);b.onclick=()=>{next=-1;halt();show(i);keep()};return b}):[]);
// ---- 計算の結果 ----
on('tune',d=>{if(d.ask){asks[d.ask]?.(d.moras);delete asks[d.ask];return}if(d.id!==id)return;if(d.error){later.cancel();if(restored)return startOver();return say('音にできませんでした: '+d.error)}
 if(d.list){const o=from?{...OPT,speed:from.speed}:OPT;S=d.list.map(s=>({s,s0:copy(s),o:{...o},o0:{...o}}));undo=[];redo=[];cur=from?spot($('t').value,from.at):0;if(from&&S.length){next=cur;only=true}from=null;list();draw();if(!S.length){next=-1;icon();return say('読める文がありません。日本語か英語の文を入れてください。')}S.forEach((_,i)=>ask(i,i===cur));keep();return}
 const s=S[d.i];if(!s||d.rev!==s.rev)return;let m=0;for(const x of d.wave)m=Math.max(m,Math.abs(x));if(m>.99)for(let i=0;i<d.wave.length;i++)d.wave[i]*=.99/m;
 const b=new AudioBuffer({length:d.wave.length,numberOfChannels:1,sampleRate:24000});b.copyToChannel(d.wave,0);arrive(s,d.rev,b);s.info=d.units;s.gaps=d.gaps;say(`${s.b.duration.toFixed(1)}秒の音を${(d.ms/1000).toFixed(2)}秒で作りました。`);
 if(d.i===cur&&!drag&&!kb&&!$('reading'))draw();if(next===d.i){next=-1;start(d.i,!only);only=false}else if(s.say&&d.i===cur&&!drag&&!kb){s.say=false;start(d.i,false)}later.check()});
/** 文章の at 文字目を含む文の番号 */
const spot=(text,at)=>{let p=0,n=0;S.forEach((s,i)=>{const j=text.indexOf(s.s.text,p);if(j<0||j>=at&&i)return;n=i;p=j+s.s.text.length});return n};
const edited=()=>S.some(s=>JSON.stringify([s.s,s.o])!==JSON.stringify([s.s0,s.o0]));
const pack=()=>copy({text:last,voice:$('voice').value,cur,S:S.map(({s,s0,o,o0})=>({s,s0,o,o0}))});
const restore=q=>{$('t').value=q.text;last=q.last??q.text;$('voice').value=q.voice;cur=Math.min(q.cur|0,q.S.length-1);later.cancel();S=q.S.map(s=>({...s,o0:s.o0??{...OPT}}));undo=[];redo=[];next=-1;id++;halt();list();draw();S.forEach((_,i)=>ask(i,i===cur));keep()};
let before=null;$('before').onclick=()=>{const q=before;before=edited()?pack():null;$('before').hidden=!before;restore(q)};
const analyze=()=>{if(edited()){before=pack();$('before').hidden=false}last=$('t').value;restored=false;id++;S=[];later.cancel();halt();list();draw();say('読みを調べています');post({id,text:$('t').value})};
$('go').onclick=()=>{audio();settle();if(play||next>=0){next=-1;halt();return}if($('t').value===last&&S.length){if(fresh(S[0]))start(0,true);else next=0;icon();return}next=0;only=false;from=null;analyze();icon()};
$('play').onclick=()=>{audio();settle();if(play){next=-1;return halt()}if(fresh(S[cur]))start(cur,false);else S[cur].say=true};
$('voice').onchange=()=>{halt();next=-1;S.forEach((s,i)=>{s.info=s.gaps=s.b=null;ask(i,i===cur)});if(S[cur]&&ctx)S[cur].say=$('live').checked;draw();keep()};
$('live').onchange=keep;$('t').oninput=keep;
// ---- 保存 ----
const later=new Later(),save=(name,list)=>{settle();if(!later.ask(list,()=>saveFile(name,wav(list.map(s=>toInt(s.b.getChannelData(0))))).catch(()=>say('保存されませんでした。'))))say('音を作っています。できたら保存します。')};
$('save').onclick=()=>save('mame-tts.wav',[S[cur]]);$('saveall').onclick=()=>save('mame-tts-all.wav',[...S]);
// ---- 開始。前回の続きがあれば戻す ----
let begun=false,restored=false;
const startOver=()=>{forget();restored=false;before=null;$('before').hidden=true;undo=[];redo=[];S=[];next=-1;from=null;$('t').value=$('t').defaultValue;$('voice').value='0';$('live').checked=true;tab=0;analyze()};
$('forget').onclick=()=>{if(confirm('入れた文と、直した内容を消します。元には戻せません。'))startOver()};
const begin=()=>{if(begun)return;begun=true;let q=null;try{q=JSON.parse(localStorage.getItem(KEY))}catch{}
 if(!q)return;if(!usable(q))return forget();$('live').checked=q.live;tab=q.tab;restored=true;restore(q)};
export const enter=()=>{begin();if(!S.length&&!last)analyze();icon()};
export const leave=()=>{next=-1;halt();for(const s of S)s.say=false};
/** ほかのタブから文を受けとる。o: {voice, speed, at: カーソルの位置} */
export const open=(text,o)=>{begin();$('t').value=text;$('voice').value=o.voice;from=o;next=-1;analyze()};
