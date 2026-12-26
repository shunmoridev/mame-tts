// 3つのタブが共有するもの: 計算をするワーカー、音の出口、WAV の保存
export const SR = 24000;
const worker = new Worker('work.js', { type: 'module' }), hear = {};
/** タブ to への計算の依頼。答えは on(to, …) で受けとる */
export const send = (to, d) => worker.postMessage({ ...d, to });
export const on = (to, f) => { hear[to] = f; };
export const trouble = t => { const e = document.getElementById('trouble'); e.textContent = t; e.hidden = !t; };
worker.onmessage = ({ data: d }) => { if (d.to) hear[d.to](d); else trouble('読み込めませんでした: ' + d.error); };
worker.onerror = e => trouble('このブラウザでは音声の計算を始められませんでした（' + (e.message || '理由は不明') + '）。');

export let ctx;
/** 音の出口を用意する。ブラウザは、クリックかキー操作があるまで音を出させない */
export const sound = () => { ctx ??= new AudioContext({ sampleRate: SR, latencyHint: 'interactive' }); if (ctx.state !== 'running') ctx.resume(); return ctx; };
export const playAt = (x, t, to = ctx.destination) => { const b = ctx.createBuffer(1, x.length, SR), n = ctx.createBufferSource(); b.copyToChannel(x, 0); n.buffer = b; n.connect(to); n.start(t); return n; };

export const toInt = x => Int16Array.from(x, v => Math.round(Math.max(-1, Math.min(1, v)) * 32767));
/** Int16Array の列 → つなげた WAV */
export const wav = parts => {
  const n = parts.reduce((a, p) => a + p.length, 0) * 2, v = new DataView(new ArrayBuffer(44)), put = (o, s) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  put(0, 'RIFF'); v.setUint32(4, 36 + n, true); put(8, 'WAVEfmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, SR, true); v.setUint32(28, SR * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); put(36, 'data'); v.setUint32(40, n, true);
  return new Blob([v, ...parts], { type: 'audio/wav' });
};
export const saveFile = async (name, blob) => { const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 9e3); };
