// 「打つ」タブ。入力欄で確定した文字をワーカーへ送り、返ってきた音を途切れないように並べて鳴らす
import { SR, ctx, on, playAt, send as post, sound } from './common.js';
const $ = i => document.getElementById('type-' + i), ta = $('t'), HOP = 256, AHEAD = .14;
const send = (d, o) => post('type', { do: d, ...o });
let ready = false, run = 0;

// ---- 音を鳴らす ----
let active = false, busy = false, head = 0, fed = 0, made = 0, nodes = [], asked = 0, late = 0, single = [];
let trace = [], marks = [];   // {t: 鳴る時刻, f0} / {t, k: かな, one}
const pump = () => {
  if (!active || busy || !ctx) return; const lack = head ? AHEAD - (head - ctx.currentTime) : AHEAD * .6; if (lack <= 0) return;
  busy = true; send('pull', { frames: Math.min(16, Math.max(2, Math.ceil(lack * SR / HOP))), run });
};
setInterval(pump, 15);
const got = d => {
  busy = false; if (d.run !== run) { pump(); return; }
  const now = ctx.currentTime;
  if (!head) { head = now + .008; hushOne(); } else if (head < now) { late++; head = now + .01; }
  d.marks.forEach(([f, k]) => marks.push({ t: head + ((fed + f) * HOP - made) / SR, k }));
  d.trace.forEach((x, f) => trace.push({ t: head + ((fed + f) * HOP - made) / SR, f0: x && x[1] ? x[0] : 0 }));
  fed += d.trace.length; made += d.wave.length;
  if (d.wave.length) {
    if (asked) { const i = d.wave.findIndex(v => Math.abs(v) > .015); if (i >= 0) { $('msg').textContent = ''; $('ms').textContent = `確定から声まで ${Math.round(performance.now() - asked + (head - now + i / SR) * 1000)} ミリ秒`; asked = 0; } }
    const n = playAt(d.wave, head); nodes.push(n); n.onended = () => nodes.splice(nodes.indexOf(n), 1); head += d.wave.length / SR;
  }
  pump(); draw();
};
const silence = () => { run++; active = false; busy = false; head = fed = made = asked = 0; for (const n of nodes) try { n.stop(); } catch {} nodes = []; const now = ctx ? ctx.currentTime : 0; trace = trace.filter(p => p.t < now); marks = marks.filter(p => p.t < now); hushOne(); };
const speaking = () => active && head > 0;

// ---- おもしろモードの1音 ----
const hushOne = () => { for (const { n, g } of single) { const t = ctx.currentTime; g.gain.cancelScheduledValues(t); g.gain.setTargetAtTime(0, t, .006); try { n.stop(t + .04); } catch {} } single = []; };
const gotOne = d => {
  const lag = Math.max(0, d.at.delay - (performance.now() - d.at.t) / 1000); if (!lag) hushOne();
  const t = ctx.currentTime + .004 + lag, g = ctx.createGain(); g.gain.value = speaking() ? .45 : 1; g.connect(ctx.destination); single.push({ n: playAt(d.one, t, g), g }); marks.push({ t: t + .03, k: d.at.k, one: true });
  if (asked) asked = 0; if (!d.at.delay) $('ms').textContent = `打ってから音まで ${Math.round(performance.now() - d.at.t + 4 + Math.max(0, d.one.findIndex(v => Math.abs(v) > .015)) / SR * 1000)} ミリ秒`; draw();
};
const SMALL = /[ぁぃぅぇぉゃゅょゎァィゥェォャュョヮ]/, kata = s => s.replace(/[ぁ-ゖ]/g, c => String.fromCharCode(c.charCodeAt(0) + 96));
let kana = '';
/** 変換中の文字が変わったとき、新しく増えたかなだけを鳴らす */
const tap = data => {
  const now = (data.match(/^[ぁ-んァ-ヶー]+/) || [''])[0], rest = data.slice(now.length), was = kana; if (/[^\x20-\x7ea-zａ-ｚＡ-Ｚ]/i.test(rest)) { kana = data; return; }
  kana = now; let i = 0; while (i < was.length && was[i] === now[i]) i++;
  if (now.length < was.length || i < was.length - 1 || i === now.length || now.length - i > 3) return;   // 消した・変換した・候補を選んだ
  if (SMALL.test(now[i]) || now[i] === 'ー') i = Math.max(0, i - 1);
  const M = now.slice(i).match(/.[ぁぃぅぇぉゃゅょゎァィゥェォャュョヮー]*/g) || [], t = performance.now(); let n = 0;
  for (const k of M) if (!/^[っッ]$/.test(k)) send('one', { kana: kata(k), high: i > 0 || n > 0, at: { t, delay: .11 * n++, k } });
};

// ---- 入力欄 ----
// 変換中の文字はブラウザが別扱いで知らせてくる。確定した分は、前に見た中身との差で取り出す
let seen = '', spot = 0, composing = false, hold = 0, fun = false;
const commit = (quiet = false) => {
  clearTimeout(hold); hold = 0; const v = ta.value, caret = Math.max(ta.selectionStart ?? v.length, 0); if (v === seen) return;
  const tail = Math.min(v.length - caret, seen.length); let p = 0; const most = Math.min(caret, seen.length - tail); while (p < most && v[p] === seen[p]) p++;
  const more = v.slice(p, caret), del = seen.length - tail - p, near = p + del === spot; seen = v; spot = caret;
  if (quiet) { send('finish'); return; }
  if (fun && !$('also').checked) return;
  sound(); if (del > 0 && near) send('cut', { n: del });
  if (!more) return;
  if (!speaking() && /[\p{L}\p{N}]/u.test(more)) asked = performance.now();
  $('hint').hidden = true; setTimeout(() => { $('hint').hidden = ctx.state === 'running'; }, 400);
  send('add', { text: more, fresh: !near });
};
const compose = data => { const k = (data.match(/^[ぁ-んー]/) || [''])[0]; if (k) send('look', { peek: k }); if (fun) { sound(); tap(data); } };
ta.addEventListener('compositionstart', () => { stopDemo(); commit(); composing = true; kana = ''; });
ta.addEventListener('compositionupdate', e => compose(e.data || ''));
ta.addEventListener('compositionend', () => { composing = false; kana = ''; commit(); setTimeout(() => composing || commit()); });   // 欄の中身が後から変わるIMEにも備える
ta.addEventListener('blur', () => { composing = false; commit(); });
ta.addEventListener('input', e => {
  if (!e.isTrusted || /^history/.test(e.inputType || '')) { commit(true); return; }
  if (e.isComposing) return; composing = false;
  clearTimeout(hold); const c = ta.value[ta.selectionStart - 1] || '';
  // 英数字を直接打っているときは、1語が終わるまで待つ
  if (/^insertText/.test(e.inputType || '') && /[A-Za-z0-9'.,]/.test(c)) hold = setTimeout(commit, 700); else commit();
});

// ---- 打つ様子 ----
let play = 0; const sleep = ms => new Promise(r => setTimeout(r, ms));
const stopDemo = () => { play++; $('demo').textContent = '打つ様子を見る'; };
// [変換中のかなの移り変わり, 確定した文字]
const SHOW = [['きょう', '今日'], ['は', 'は'], ['あさ', '朝'], ['から', 'から'], ['とても', 'とても'], ['いいてんき', 'いい天気'], ['です。', 'です。'], ['さんじ', '三時'], ['に', 'に'], ['えきまえ', '駅前'], ['で', 'で'], ['まちあわせ', '待ち合わせ'], ['しませんか？', 'しませんか？']];
const demo = async () => {
  if ($('demo').textContent === '見るのをやめる') { stopDemo(); return; }
  sound(); wipe(); const id = ++play; $('demo').textContent = '見るのをやめる';
  for (const [k, w] of SHOW) {
    const base = seen; kana = ''; let i = 0;
    while (i < k.length) { i++; if (SMALL.test(k[i] || '')) i++; await sleep(150); if (play !== id) return; ta.value = base + k.slice(0, i); compose(k.slice(0, i)); }
    await sleep(170); if (play !== id) return; ta.value = base + w; ta.setSelectionRange(ta.value.length, ta.value.length); await sleep(w === k ? 0 : 130); if (play !== id) return; kana = ''; commit(); ta.scrollTop = 1e6;
  }
  stopDemo();
};

// ---- 声の高さの線 ----
const cv = $('c'), g = cv.getContext('2d'); let frame = 0;
const paint = () => {
  frame = 0; if (!cv.clientWidth) return;   // ほかのタブを見ている
  const w = cv.clientWidth, h = cv.clientHeight, r = devicePixelRatio || 1; if (cv.width !== Math.round(w * r)) { cv.width = Math.round(w * r); cv.height = Math.round(h * r); }
  g.setTransform(r, 0, 0, r, 0, 0); g.clearRect(0, 0, w, h); const now = ctx ? ctx.currentTime : 0, px = Math.max(120, w / 5), X = t => w * .72 + (t - now) * px, Y = f => 122 - Math.log2(f / 80) / Math.log2(450 / 80) * 104, F = getComputedStyle(cv).fontFamily;
  g.font = '13px ' + F; g.lineWidth = 1; g.textAlign = 'left';
  for (const f of [100, 200, 400]) { g.strokeStyle = '#ffffff1c'; g.beginPath(); g.moveTo(58, Y(f)); g.lineTo(w, Y(f)); g.stroke(); g.fillStyle = '#93a4bd'; g.fillText(f + ' Hz', 10, Y(f) + 4); }
  while (trace.length && X(trace[0].t) < 40) trace.shift(); while (marks.length && X(marks[0].t) < 40) marks.shift();
  g.strokeStyle = '#ffffff40'; g.beginPath(); g.moveTo(w * .72, 8); g.lineTo(w * .72, h - 8); g.stroke();
  g.lineWidth = 3; g.lineCap = g.lineJoin = 'round'; let q = null;
  for (const p of trace) { if (p.f0 && q && q.f0 && p.t - q.t < .03 && X(q.t) > 58) { g.strokeStyle = p.t > now ? '#4a6180' : '#43d1c9'; g.beginPath(); g.moveTo(X(q.t), Y(q.f0)); g.lineTo(X(p.t), Y(p.f0)); g.stroke(); } q = p; }
  g.font = '600 16px ' + F; g.textAlign = 'center'; let end = -99, endOne = -99;
  for (const m of [...marks].sort((a, b) => a.t - b.t)) { const half = g.measureText(m.k).width / 2, x = Math.max(X(m.t) + 8, (m.one ? endOne : end) + half + 1); if (m.one) endOne = x + half; else end = x + half; if (x - half < 62) continue; g.fillStyle = m.t > now ? '#5f7694' : m.one ? '#43d1c9' : '#fff'; g.fillText(m.k, x, m.one ? 178 : 154); }
  if (!marks.length && !trace.length) { g.font = '14px ' + F; g.fillStyle = '#93a4bd'; g.fillText(ready ? '鳴っている声の高さと読みが、ここに流れます' : '声を読み込んでいます', w * .36 + 29, 154); }
  if (active || marks.length || trace.length) draw();
};
const draw = () => { frame ||= requestAnimationFrame(paint); };
new ResizeObserver(draw).observe(cv);

// ---- 設定 ----
const opts = () => ({ voice: +$('voice').value, speed: +$('speed').value, wait: +$('wait').value });
const label = () => { $('speedO').textContent = (+$('speed').value).toFixed(1) + '倍'; $('waitO').textContent = (+$('wait').value).toFixed(1) + '秒'; };
const hush = () => { silence(); send('clear', opts()); };
const wipe = () => { hush(); ta.value = seen = ''; spot = 0; clearTimeout(hold); marks = []; trace = []; draw(); };
for (const i of ['voice', 'speed', 'wait']) $(i).addEventListener('input', () => { label(); if (i === 'voice') hush(); else send('set', opts()); });
for (const i of ['m0', 'm1']) $(i).addEventListener('change', () => { fun = $('m1').checked; $('alsoL').hidden = !fun; });
$('stop').onclick = () => { stopDemo(); hush(); seen = ta.value; spot = seen.length; ta.focus(); };
$('wipe').onclick = () => { stopDemo(); wipe(); ta.focus(); };
$('demo').onclick = demo;
on('type', d => {
  if (d.wave) got(d); else if (d.one) gotOne(d);
  else if (d.wake) { if (!active) { active = true; head = 0; } pump(); }
  else if (d.idle) { busy = false; if (d.run === run) { active = false; head = 0; } }
  else if (d.ready) { ready = true; $('ms').textContent = '準備できました'; $('demo').disabled = false; send('set', opts()); draw(); }
  else if (d.error) $('msg').textContent = 'この部分は読めませんでした: ' + d.error;
});

export const start = toTune => {
  $('tune').onclick = () => {
    stopDemo(); const v = ta.value, at = ta.selectionStart ?? v.length; if (!v.trim()) { $('msg').textContent = '先に文を打ってください。'; ta.focus(); return; }
    // 長いときは、カーソルのある段落だけを渡す
    const a = v.length > 2000 ? v.lastIndexOf('\n', at - 1) + 1 : 0, b = v.length > 2000 ? (v + '\n').indexOf('\n', at) : v.length;
    toTune(v.slice(a, b), { voice: +$('voice').value, speed: +$('speed').value, at: at - a });
  };
  label(); draw();
};
export const enter = draw;
export const leave = () => { stopDemo(); commit(true); hush(); };
