// 「読む」タブ。長い文章を、できた音から順に鳴らす。止めた所から続けられ、文を押すとそこから読む
import { SR, ctx, on, playAt, saveFile, send, sound, toInt, wav } from './common.js';
const $ = i => document.getElementById('read-' + i), AHEAD = 2.5, BLOCK = SR / 2;
const EX = [
  ['会話', 'ねえ、今日の晩ごはん、何にする？ 私はカレーが食べたいな！'],
  ['案内放送', 'まもなく、二番線に電車がまいります。黄色い線の内側まで、お下がりください。'],
  ['数字', '2024年の売り上げは、前の年より15%多い、3億2000万円でした。'],
  ['早口言葉', '隣の客はよく柿食う客だ。東京特許許可局。赤巻紙、青巻紙、黄巻紙。'],
  ['小説', 'メロスは激怒した。必ず、かの邪智暴虐の王を除かなければならぬと決意した。メロスには政治がわからぬ。メロスは、村の牧人である。笛を吹き、羊と遊んで暮して来た。けれども邪悪に対しては、人一倍に敏感であった。きょう未明メロスは村を出発し、野を越え山越え、十里はなれた此のシラクスの市にやって来た。メロスには父も、母も無い。女房も無い。十六の、内気な妹と二人暮しだ。この妹は、村の或る律気な一牧人を、近々、花婿として迎える事になっていた。結婚式も間近かなのである。'],
  ['English', 'Hello! I am a very small voice. I can read English, too.'],
  ['日英まぜて', 'GitHubでコードを公開しました。Thank you for reading!'],
];
// S: 文ごとの {t: 文, parts: 音, n: 長さ, end: 作り終えたか}。play: 鳴らしている間だけある。mark: 止めた場所
let id = 0, S = [], made = false, busy = false, key = '', play = null, mark = null, raf = 0, lit = null, sum = 0, t0 = 0, wait = null;
const say = t => { $('msg').textContent = t; }, keyNow = () => JSON.stringify([$('t').value, $('voice').value, $('speed').value]);
const label = () => { $('go').textContent = play ? '止める' : mark && key === keyNow() ? '続きから読む' : '読み上げる'; $('save').disabled = !made || !S.length || key !== keyNow(); };

// ---- 鳴らす。少し先の分だけを並べておく ----
const where = () => { const now = ctx.currentTime, m = play.marks.findLast(m => m.t <= now) ?? play.marks[0]; return m ? { i: m.i, off: Math.max(0, Math.min(S[m.i].n, m.off + Math.round((now - m.t) * SR))) } : { i: play.i, off: play.off }; };
/** 文 i の off から len 個までを取り出す。まだなければ null */
const take = (i, off, len) => { let p = 0; for (const x of S[i].parts) { if (off < p + x.length) return Float32Array.from(x.subarray(off - p, off - p + len), v => v / 32767); p += x.length; } return null; };
const pump = () => {
  const p = play; if (!p) return;
  while (p.at < ctx.currentTime + AHEAD) {
    const s = S[p.i], x = s && take(p.i, p.off, BLOCK);
    if (!x) { if (s?.end && p.i + 1 < S.length) { p.i++; p.off = 0; continue; } if (made && !p.nodes.size) { stop(); mark = null; label(); } return; }
    if (p.at < ctx.currentTime) p.at = ctx.currentTime + .008;
    const n = playAt(x, p.at); p.nodes.add(n); n.onended = () => { p.nodes.delete(n); if (play === p) pump(); };
    p.marks.push({ t: p.at, i: p.i, off: p.off }); if (p.marks.length > 40) p.marks.shift(); p.at += x.length / SR; p.off += x.length;
  }
};
setInterval(pump, 500);
const stop = () => { if (!play) return; mark = where(); for (const n of play.nodes) { n.onended = null; try { n.stop(); } catch {} } play = null; cancelAnimationFrame(raf); paint(); label(); };
const from = (i, off) => { stop(); sound(); send('read', { hold: false }); play = { i, off, at: 0, nodes: new Set(), marks: [] }; mark = null; label(); pump(); tick(); };
const paint = () => {
  const w = play?.marks.length ? where() : mark, e = w ? $('list').children[w.i] : null;
  if (e !== lit) { lit?.classList.remove('on'); e?.classList.add('on'); lit = e; if (e && play) { const L = $('list'), y = e.offsetTop - L.offsetTop; if (y < L.scrollTop || y + e.offsetHeight > L.scrollTop + L.clientHeight) L.scrollTop = y - L.clientHeight * .25; } }
  if (e) e.style.setProperty('--p', S[w.i].n ? w.off / S[w.i].n : 0);
};
const tick = () => { paint(); if (play) raf = requestAnimationFrame(tick); };

// ---- 文の一覧 ----
let toTune;
const row = (s, i) => {
  const e = document.createElement('div'), b = document.createElement('button'), c = document.createElement('button'), k = document.createElement('small');
  b.type = c.type = 'button'; b.className = 'say'; b.textContent = s.t; k.textContent = s.kana.replace(/\//g, ' ').replace(/_/g, '、'); if (s.kana) b.append(k); b.onclick = () => from(i, 0);
  c.textContent = '調声'; c.ariaLabel = `「${s.t}」を調声する`; c.onclick = () => toTune(s.t, { ...s.o, at: 0 }); e.append(b, c); return e;
};
on('read', d => {
  if (d.id !== id) return;
  if (d.error) { busy = false; stop(); label(); return say('音にできませんでした: ' + d.error); }
  if (d.text) { if (S.length) S.at(-1).end = true; const s = S[d.i] = { t: d.text, kana: d.kana, parts: [], n: 0, end: false, o: JSON.parse(key).slice(1).map(Number) }; s.o = { voice: s.o[0], speed: s.o[1] }; $('list').append(row(s, d.i)); return; }
  if (d.audio) {
    const s = S[d.i], x = d.audio; s.parts.push(toInt(x)); s.n += x.length;
    if (wait === null) { const k = x.findIndex(v => Math.abs(v) > .01); if (k >= 0) wait = performance.now() - t0 + (sum + k) / SR * 1000; }
    sum += x.length; pump();
    if (play) say(`${wait === null ? '' : `声が出るまで${(wait / 1000).toFixed(2)}秒。`}${long(sum / SR)}の音を${(d.ms / 1000).toFixed(2)}秒で作りました。`);
  }
  if (d.end) { busy = false; made = true; if (S.length) S.at(-1).end = true; else { play = null; say('読める文がありません。日本語か英語の文を入れてください。'); } pump(); label(); }
});
const long = s => s < 60 ? s.toFixed(1) + '秒' : Math.floor(s / 60) + '分' + Math.floor(s % 60) + '秒';
const begin = () => {
  stop(); key = keyNow(); S = []; made = false; busy = true; mark = null; lit = null; sum = 0; wait = null; $('list').replaceChildren(); $('list').scrollTop = 0; say('準備しています'); t0 = performance.now();
  send('read', { id: ++id, text: $('t').value, voice: +$('voice').value, speed: +$('speed').value }); from(0, 0);
};
$('go').onclick = () => {
  if (play) { stop(); send('read', { hold: true }); if (busy) say('止めています。「続きから読む」を押すと、残りの音も作ります。'); return; }
  if (key === keyNow() && (busy || S.length)) return mark ? from(mark.i, mark.off) : from(0, 0); begin();
};
for (const i of ['t', 'voice', 'speed']) $(i).addEventListener('input', () => { $('speedv').textContent = (+$('speed').value).toFixed(1) + '倍'; label(); });
$('save').onclick = () => saveFile('mame-tts.wav', wav(S.flatMap(s => s.parts))).catch(() => say('保存されませんでした。'));

export const start = f => {
  toTune = f;
  $('ex').append(...EX.map(([n, t]) => { const b = document.createElement('button'); b.type = 'button'; b.textContent = n; b.onclick = () => { $('t').value = t; begin(); }; return b; })); label();
};
export const enter = () => {};
export const leave = () => { stop(); send('read', { hold: true }); };
