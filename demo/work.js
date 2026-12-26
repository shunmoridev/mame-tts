// 重い計算を画面と別の流れで行う。3つのタブの依頼 {to: 'type' | 'read' | 'tune', …} に答える。
import Yomi from '../src/mame-yomi.js';
import Voice from '../src/chibi-tts-looped-cnn.js';
import English from '../src/english.js';
import Talk from './talk.js';
const get = async f => { const r = await fetch('../models/' + f); if (!r.ok) throw new Error(`${f} (${r.status})`); return new Uint8Array(await r.arrayBuffer()); };
const answer = (to, d, move) => postMessage({ to, ...d }, move ?? []), why = e => String(e && e.message || e);
// setTimeout は続けて呼ぶと4ミリ秒ずつ待たされるので、次の依頼を受けとる合間はメッセージで作る
const port = new MessageChannel(), waiting = []; port.port1.onmessage = () => waiting.shift()();
const rest = () => new Promise(r => { waiting.push(r); port.port2.postMessage(0); });

// ---- 打つ: 文字が増えるたびに受けとり、頼まれた分だけ音を返す ----
function typing([Y, K, E]) {
  const say = (d, move) => answer('type', d, move), { soft } = Voice.parts, talk = new Talk(Y, K, E), ones = new Map(); let timer = 0;
  const wake = () => { clearTimeout(timer); const t = talk.soon; if (t === null) { if (!talk.idle) say({ wake: true }); } else if (t <= 0) say({ wake: true }); else timer = setTimeout(wake, t * 1000 + 1); };
  const act = {
    add(d) { talk.add(d.text, d); wake(); }, look(d) { talk.look(d.peek); wake(); }, cut(d) { talk.cut(d.n); wake(); }, finish() { talk.finish(); wake(); },
    clear(d) { if (d.voice !== talk.who) ones.clear(); talk.clear(); talk.use(d.voice); talk.speed = d.speed; talk.wait = d.wait; },
    set(d) { if (d.voice !== talk.who) { ones.clear(); talk.clear(); talk.use(d.voice); } if (d.speed !== talk.speed) ones.clear(); talk.speed = d.speed; talk.wait = d.wait; },
    pull(d) {
      const r = talk.pull(d.frames); if (!r) { say({ idle: true, run: d.run }); wake(); return; }
      const wave = soft(r.wave); say({ wave, run: d.run, marks: r.marks.map(([f, t]) => [f, t]), trace: r.trace }, [wave.buffer]);
    },
    one(d) {
      const k = d.kana + (d.high ? 1 : 0); let w = ones.get(k);
      if (!w) { const x = talk.one(d.kana, d.high); if (!x) return; ones.set(k, w = soft(x)); }
      say({ one: w, at: d.at });
    },
  };
  // 最初の数回は遅いので、読み込んだときに空回しをしておく
  for (let i = 0; i < 6; i++) { talk.add('今日は良い天気です。'); while (talk.pull(12)); }
  talk.clear(); talk.use(0); say({ ready: true });
  return d => { try { act[d.do](d); } catch (e) { talk.clear(); talk.use(talk.who); say({ error: why(e) }); say({ idle: true, run: d.run }); } };
}

// ---- 読む: 長い文章を1文ずつ読み、できた音から順に返す ----
function reading([Y, K, E]) {
  let now = 0, hold = false, held = [];
  return async d => {
    if (d.hold !== undefined) { hold = d.hold; if (!hold) held.splice(0).forEach(f => f()); return; }   // 他のタブを使っている間は休む
    now = d.id; if (d.stop) return;
    try {
      let i = -1, last, ms = 0, t = performance.now();
      for (const { s, audio } of K.read(Voice.each(Y, d.text, E), d)) {
        ms += performance.now() - t;
        if (s !== last) { last = s; i++; answer('read', { id: d.id, i, text: s.text, kana: s.en ? '' : Yomi.mark(Y.read(E.mix(s.text))) }); }
        answer('read', { id: d.id, i, audio, ms }, [audio.buffer]);
        await rest(); while (hold && now === d.id) await new Promise(f => held.push(f));
        if (now !== d.id) return; t = performance.now();
      }
      answer('read', { id: d.id, end: true });
    } catch (e) { answer('read', { id: d.id, error: why(e) }); }
  };
}

// ---- 調声: 文章を編集できる形にし、1文ずつ音にして返す ----
function tuning([Y, K, E]) {
  const want = new Map(); let busy = false;
  function make({ s, voice, speed, range, shift }) {
    const e = Voice.encode(s), trace = { base: [], frames: [], f0: [] }, wave = K.synth(e, { voice, speed, shift, range, trace }), { base, f0 } = trace, st = [0], sec = i => st[i] * Voice.HOP / Voice.SR;
    for (const n of trace.frames) st.push(st.at(-1) + n);
    // f はずらす前の高さ (log Hz)、l は音素ごとの自動の長さ (秒)、t0 と t1 は鳴る時刻
    const units = e.units.map(u => { const n = u.m.phonemes.length, a = st[u.i + n - 1], b = st[u.i + n]; return { u, n, a, b }; });
    const mean = ({ a, b }) => { let x = 0; for (let t = a; t < b; t++) x += f0[t]; return x / (b - a); }, mid = Voice.MID[voice];
    return { wave, units: units.map(q => ({ f: mid + (mean(q) - mid) * range + shift, on: q.u.voiced, whisper: !!q.u.whisper, can: !!q.u.can, l: Array.from({ length: q.n }, (_, k) => base[q.u.i + k] * Voice.HOP / Voice.SR), t0: sec(q.u.i), t1: sec(q.u.i + q.n) })), gaps: e.seps.map(i => base[i] * Voice.HOP / Voice.SR) };
  }
  return async d => {
    try {
      if (d.text !== undefined) { want.clear(); return answer('tune', { id: d.id, list: Voice.plan(Y, d.text, E) }); }
      if (d.kana !== undefined) { const m = Voice.moras(d.kana); return answer('tune', { id: d.id, ask: d.ask, moras: m.map(x => x.text).join('') === d.kana ? m : null }); }
      want.set(d.i, d); if (busy) return; busy = true;   // 同じ文の古い依頼は、新しい依頼で置きかわる
      while (want.size) {
        const q = [...want.values()].sort((a, b) => b.first - a.first || a.i - b.i)[0]; want.delete(q.i);
        const t = performance.now(), r = make(q); answer('tune', { id: q.id, i: q.i, rev: q.rev, ms: performance.now() - t, ...r }, [r.wave.buffer]);
        await rest();
      }
      busy = false;
    } catch (e) { busy = false; answer('tune', { id: d.id, error: why(e) }); }
  };
}

const parts = Promise.all([get('mame-yomi.bin').then(Yomi.load), get('chibi-tts-looped-cnn.bin').then(Voice.load), get('english.bin').then(English.load)])
  .then(m => ({ type: typing(m), read: reading(m), tune: tuning(m) })).catch(e => { postMessage({ error: why(e) }); });
onmessage = async ({ data: d }) => (await parts)?.[d.to](d);
