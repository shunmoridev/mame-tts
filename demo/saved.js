// ブラウザに残した「調声」の続きが、今の版で使えるかを調べる
import Voice from '../src/chibi-tts-looped-cnn.js';
const LIMIT = { speed: [.5, 2], shift: [-6, 6], range: [0, 2] }, whole = (x, most) => Number.isInteger(x) && x >= 0 && x <= most;
const options = o => Object.entries(LIMIT).every(([k, [lo, hi]]) => Number.isFinite(o[k]) && o[k] >= lo && o[k] <= hi);
// encode() は、壊れた所があればエラーになる
const sentence = s => !!Voice.encode(s).ids.length && typeof s.text === 'string' && s.phrases.every(p => typeof p.pause === 'boolean' && p.moras.every(m => typeof m.text === 'string'));
export const usable = q => {
  try {
    return typeof q.text === 'string' && typeof (q.last ?? '') === 'string' && ['0', '1', '2', '3'].includes(q.voice) && typeof q.live === 'boolean' && whole(q.tab, 2) && whole(q.cur, 1e6)
      && Array.isArray(q.S) && q.S.length > 0 && q.S.every(x => sentence(x.s) && sentence(x.s0) && options(x.o) && options(x.o0 ?? x.o));
  } catch { return false; }
};
