// 打ちながらしゃべる仕組み。確定した文字を足していくと、鳴らす音を少しずつ返す。
//  - 鳴らし終えた拍は変えない。まだ鳴っていない拍は、続きの文字が来るたびに読みと抑揚を決め直す
//  - 声の設定値 (フレーム) の段階でつなぐので、声の高さや波の位相は途切れない
//  - 息をついた後の続きも、前の文字を踏まえた読みと抑揚で始める
import Voice from '../src/chibi-tts-looped-cnn.js';
import { matmul } from '../src/matmul.js';
const Talk = (() => {
  const { OUT, ID, Flow, Tape, Vocoder, rn, plan, flat, devoice, moras } = Voice.parts;
  const GAIN = [97, 98, 131, 132, 133, 134], STOP = /[。．！？!?\n]/, WORD = /[\p{L}\p{N}]/u;
  const turnDown = (v, o, g) => { const x = Math.log(Math.max(1e-6, g)); for (const k of GAIN) v[o + k] = Math.max(-30, v[o + k] + x); };

  const vague = t => /[一-鿿々A-Za-z0-9０-９]$/.test(t);   // 続きの文字で読みが変わりやすい終わり方

  /** 句 → 拍の列 {p: 音素, v: 高さの記号, sep: 後ろの区切り, t: かな, e: 元の字} */
  function units(P, end) {
    const s = plan(P, end), src = []; if (!s) return [];
    for (const q of P) src.push(...moras(q.kana, q.src, src));
    return flat(s).map(({ m, p, v, sep }, i) => ({ p, v, sep, t: m.text, e: src[i].e }));
  }
  /** 拍の列 → 声のモデルへの入力。at は各拍の最初の番号、who は番号ごとの拍 */
  function lay(units) {
    const U = units.map(u => ({ ...u, p: [...u.p] })); devoice(U);
    const ids = [1], pitch = [0], who = [-1], at = [];
    U.forEach((u, m) => {
      at.push(ids.length);
      u.p.forEach((p, i) => { ids.push(typeof p === 'number' ? p : ID[p]); pitch.push(u.vs ? u.vs[i] : u.v); who.push(m); });
      if (u.sep) { ids.push(ID[u.sep]); pitch.push(0); who.push(m); }
    });
    ids.push(2); pitch.push(0); who.push(U.length);
    return { ids, pitch, who, at };
  }

  /** 番号 k の音の途中 (frac) から後の設定値を1フレームずつ返す: {v, k, frac}。前の音は文脈としてだけ使う */
  function* frames(voice, { ids, pitch }, k0, frac, { who = 0, speed = 1, lead = 5, block = 12 } = {}) {
    const { w, c } = voice, d = c.d, s0 = Math.max(0, k0 - 40), N = ids.length, enc = new Flow(voice, 'enc', c.eb, c.el), dec = new Flow(voice, 'dec', c.db, c.dl), X = new Tape(d), of = [];
    let fed = s0, seen = s0, all = false, from = -1, used = 0;
    const more = () => {
      const n = Math.min(N - fed, fed === s0 ? k0 - s0 + 24 : 12), h = new Float32Array(n * d);
      for (let i = 0; i < n; i++) for (let j = 0; j < d; j++) h[i * d + j] = w.tok[ids[fed + i] * d + j] + w.pit[pitch[fed + i] * d + j] + w.v1[who * d + j];
      fed += n; const e = enc.push(rn(h, d), fed === N), m = e.length / d, u = matmul(e, m, d, w.dur, 2);
      for (let i = 0; i < m; i++, seen++) {
        const id = ids[seen], on = id === 4 || id >= 8 || id === 1 || id === 2 || u[i * 2 + 1] + w.durb[1] > 0, T = on ? Math.max(1, Math.round(Math.expm1(Math.min(6, Math.max(0, u[i * 2] + w.durb[0]))) / speed)) : 0, x = new Float32Array(T * d);
        for (let t = 0; t < T; t++) { const r = (t + .5) / T, f = [r, 1 - r, Math.log1p(T) / 4, Math.min(t, T - 1 - t, 8) / 8];
          for (let j = 0; j < d; j++) { let s = e[i * d + j] + w.v2[who * d + j]; for (let q = 0; q < 4; q++) s += f[q] * w.pos[q * d + j]; x[t * d + j] = s; } }
        if (seen === k0) from = X.end + (frac < 0 ? Math.max(0, T + frac) : Math.min(T, Math.round(frac * T)));   // frac が負なら終わりからのフレーム数
        if (T) X.push(rn(x, d)); for (let t = 0; t < T; t++) of.push([seen, t / T, T]);
      }
      all = fed === N;
    };
    if (!(k0 >= 0 && k0 < N)) throw new RangeError(`k0=${k0} N=${N}`);
    while (from < 0) more();
    if (k0 === 0 && !frac) from = Math.max(0, of.findIndex(o => o[0] > 0) - lead);
    used = Math.max(0, from - voice.ahead); let out = used, goal = from + voice.ahead + block;
    for (; ; goal += block) {
      while (!all && X.end < goal + 1) more();
      const to = Math.min(goal, X.end), end = all && to === X.end, v = voice.out(dec.push(X.cut(used, to), end)); used = to; X.drop(to);
      for (let i = 0; i < v.length; i += OUT, out++) if (out >= from) {
        const [k, r, T] = of[out], x = v.slice(i, i + OUT);
        if (ids[k] === 2) turnDown(x, 0, .5 - .5 * Math.cos(Math.PI * Math.min(1, Math.max(0, (.75 - r) * 4))));   // 文の終わりは静かに消す
        yield { v: x, k, r, T };
      }
      if (end) return;
    }
  }

  class Talk {
    /** wait: 短い確定の後に、続きを待つ時間 (秒) */
    constructor(reader, voice, english, { who = 0, speed = 1, wait = .3, now = () => performance.now() / 1000 } = {}) {
      Object.assign(this, { reader, voice, english, who, speed, wait, now, Q: [], voc: null, last: null, fade: [], rest: 0 }); this.use(who);
    }
    use(who) { this.who = who; this.voc = new Vocoder([1.2, 0, 0, 0][who]); this.last = null; this.rest = 0; }
    clear() { this.Q = []; this.gen = null; this.fade = []; if (this.last) this.rest = Math.max(this.rest, 0); }

    /** 文章 → 拍の列。peek は変換中のかなで、読みを決める手がかりにだけ使う */
    units(text, end, peek = '') {
      const E = this.english, Y = this.reader;
      if (E.constructor.isEnglish(text)) {
        const s = E.symbols(text + (end === '_' ? '' : end)); if (!s) return [];
        const U = []; let u = null;
        s.ids.forEach((id, i) => { if (id < 3) return; if (id < 8) { if (u) { u.sep = { 3: '<sp>', 5: '_', 6: '?', 7: '!' }[id] || '_'; u = null; } return; } if (!u) U.push(u = { p: [], vs: [], v: 0, sep: '', t: '', en: true }); u.p.push(id); u.vs.push(s.pitch[i]); });
        const W = E.constructor.words(text); U.forEach((u, i) => u.t = W.length === U.length ? W[i][0] : '・'); return U;
      }
      const out = Y.read(E.mix(text + peek)), P = Y.constructor.phrases(out), M = units(P, end);
      if (peek) { const tail = new Set(out.slice(-peek.length)); while (M.length && tail.has(M.at(-1).e)) M.pop(); if (M.length) M.at(-1).sep = end; }
      return M.map(({ p, v, sep, t }) => ({ p, v, sep, t }));
    }

    /** 確定した文字を足す。fresh なら前の文とつなげない */
    add(text, { peek = '', fresh = false, at = this.now() } = {}) {
      if (fresh) this.finish();
      for (const m of text.matchAll(/(?:[^。．！？!?\n]|(?<=[0-9０-９])．(?=[0-9０-９]))+|[。．！？!?\n]+[」』）)】〉》"”]*/g)) {
        let s = this.Q.at(-1); if (s?.late) this.flush(s);
        if (STOP.test(m[0][0])) { if (s && !s.closed) { s.closed = true; this.plan(s, '', /[?？]/.test(m[0]) ? '?' : /[!！]/.test(m[0]) ? '!' : '_'); } continue; }
        if (!s || s.closed || (s.text.length > 150 && s.pos?.over)) { if (s) s.closed = true; s = { text: '', units: [], end: '_', closed: false, pos: null, since: at }; this.Q.push(s); }
        if (!s.pos && !s.units.length) s.since = at;
        const rest = m.index + m[0].length < text.length;
        if (s.pos && !rest && !peek && this.wait && vague(m[0])) s.late = { more: m[0], until: at + this.wait };   // 前の分を鳴らしながら、続きの1字を待つ
        else this.plan(s, m[0], '_', rest ? '' : peek);
      }
    }
    /** 変換中のかなが変わった。漢字で終わる確定なら、最初の1字を送り仮名などの手がかりにする */
    look(peek) { const s = this.Q.at(-1); if (s?.late && peek) { this.flush(s, peek); return; } if (s && !s.closed && s.text && peek && s.peek !== peek[0] && vague(s.text)) this.plan(s, '', '_', peek); }
    /** 打った文字を後ろから消した。false なら、消した先が前の文 */
    cut(n) {
      const s = this.Q.at(-1); if (s?.late) this.flush(s); if (!s || s.closed || n >= s.text.length) { if (s) { if (s.pos && !s.pos.over) this.hush(s); else if (!s.pos) this.Q.pop(); s.closed = true; } return; }
      s.text = s.text.slice(0, -n); const N = this.units(s.text, '_');
      if (s.pos && !N.slice(0, s.pos.m + 1).every((u, i) => u.p.join() === s.units[i]?.p.join())) { if (!s.pos.over) this.hush(s); s.closed = true; return; }
      if (!s.pos || (!s.pos.over && N.length > s.pos.m + 1)) { s.units = N; if (s.pos) this.join(s); } else { if (!s.pos.over) this.hush(s); s.units = N; s.pos = { m: N.length - 1, over: true }; }
    }
    finish() { const s = this.Q.at(-1); if (s?.late) this.flush(s); if (s) s.closed = true; }
    flush(s, peek) { const { more } = s.late; s.late = null; this.plan(s, more, '_', peek); }
    hush(s) { this.gen = null; if (this.last) for (let i = 1; i <= 4; i++) { const v = this.last.slice(); turnDown(v, 0, 1 - i / 4); this.fade.push(v); } s.pos.over = true; }

    /** 文 s に文字を足して、拍の列を決め直す */
    plan(s, more, end, peek = '') {
      const old = s.units, before = s.text, done = s.pos ? s.pos.m + 1 : 0; s.text += more; s.end = end; peek = s.peek = vague(s.text) ? peek.slice(0, 1) : '';
      if (more && !WORD.test(more) && !WORD.test(s.text)) return;
      let N = this.units(s.text, end, peek);
      const same = (a, b) => a && b && a.p.join() === b.p.join();
      if (done && old.length) {
        if (N.length >= done && old.slice(0, done).every((u, i) => same(u, N[i]))) N = [...old.slice(0, done).map((u, i) => ({ ...u, sep: N[i].sep })), ...N.slice(done)];
        else { s.changed = (s.changed || 0) + 1; const tail = more && WORD.test(more) ? this.units(more, end, peek) : []; if (tail.length && old.length) old.at(-1).sep = ''; N = [...old, ...tail]; if (!tail.length) N.at(-1).sep = end; }   // もう口に出した読みと食い違うので、足した分だけを読む
        if ((s.pos.over || s.pos.i >= N[done - 1].p.length) && N.length > done && !(N[done - 1].sep === '_')) N[done - 1].sep = '_';   // 息をついた所
      }
      s.units = N; if (s.pos && !(s.pos.over && N.length <= done)) this.join(s);
    }
    /** 今の場所から先を、新しい拍の列で作り直す */
    join(s) {
      const F = s.flat = lay(s.units), p = s.pos;
      if (p.over) { const k = F.at[p.m + 1] - 1; this.gen = frames(this.voice, F, k, -3, this); this.blend = 0; s.pos = { m: p.m, i: p.m < 0 ? 0 : k - F.at[p.m], r: .9, T: 0 }; s.wake = true; return; }
      const old = this.gen; this.tail = []; for (let i = 0; i < 4 && old; i++) { const n = old.next(); if (n.done) break; this.tail.push(n.value.v); }
      this.gen = p.m < 0 ? frames(this.voice, F, 0, p.r, this) : frames(this.voice, F, F.at[p.m] + p.i, p.r + (p.T ? 1 / p.T : 0), this); this.blend = this.tail.length;
    }
    /** 話し始めてよいか。漢字で終わる確定だけ、続きの1字を少し待つ */
    due(s) { return this.left(s) <= 0; }
    left(s) { return s.closed || s.peek || !vague(s.text) ? 0 : s.since + this.wait - this.now(); }

    /** 次の n フレーム分の音。何も鳴らすものがなければ null。marks は [フレーム, 拍] */
    pull(n = 6) {
      const got = [], marks = [], trace = []; let sent = null;
      while (got.length < n) {
        if (this.fade.length) { got.push(this.last = this.fade.shift()); trace.push(null); continue; }
        const s = this.Q[0]; let f = null; if (s?.late && this.now() >= s.late.until) this.flush(s);
        if (s && !this.gen && !s.pos && s.units.length && this.due(s)) { s.flat = lay(s.units); s.pos = { m: -1, i: 0, r: 0, T: 0 }; this.gen = frames(this.voice, s.flat, 0, 0, this); this.blend = 0; s.wake = true; }
        if (this.gen) { const x = this.gen.next(); if (x.done) { this.gen = null; if (s) { s.pos.over = true; s.pos.m = s.units.length - 1; } } else f = x.value; }
        if (f) {
          const m = s.flat.who[f.k], v = f.v;
          if (this.blend) { const o = this.tail[this.tail.length - this.blend], a = (this.tail.length - this.blend + 1) / (this.tail.length + 1); for (let j = 0; j < OUT; j++) v[j] = o[j] + (v[j] - o[j]) * a; this.blend--; }
          if (s.wake) { turnDown(v, 0, .3); s.wake = false; }
          if (m < 0) s.pos = { m, i: 0, r: f.r, T: f.T }; else if (m >= s.units.length) s.pos = { m: m - 1, over: true }; else { if (s.pos.m !== m) marks.push([got.length, s.units[m].t, s]); s.pos = { m, i: f.k - s.flat.at[m], r: f.r, T: f.T }; }
          this.last = v; this.rest = 0; got.push(v); sent = s; const voiced = 'aiueoN'.includes(s.units[m]?.p[s.pos.i]) || s.units[m]?.en; trace.push([Math.min(1100, 200 * Math.exp(v[0])), voiced ? 1 : 0]); continue;
        }
        if (s && ((s.closed && (!s.units.length || s.pos?.over)))) { this.Q.shift(); continue; }
        if (!this.last || this.rest >= 4) { if (!got.length) return null; break; }   // 静か
        const v = this.last.slice(); turnDown(v, 0, 1e-6); this.rest++; got.push(v); trace.push(null);
      }
      const V = new Float32Array(got.length * OUT); got.forEach((v, i) => V.set(v, i * OUT));
      return { wave: this.voc.push(V, false), marks, trace };
    }
    get idle() { return !this.gen && !this.fade.length; }
    /** 話し終えて閉じた文を片付ける。残しておくと、次の文が始まらない */
    tidy() { while (!this.gen && this.Q[0]?.closed && (!this.Q[0].units.length || this.Q[0].pos?.over)) this.Q.shift(); }
    /** 次に話し始めるまでの秒数 (なければ null) */
    get soon() { this.tidy(); const s = this.Q[0]; if (s?.late && this.idle) return Math.max(0, s.late.until - this.now()); if (!s || s.pos || !s.units.length || !this.idle) return null; return Math.max(0, this.left(s)); }

    /** おもしろモードの1音 */
    one(kana, high) {
      const M = units([{ kana, fall: -1, pause: false, src: [...kana].map(c => ({ c })) }], '_'); if (!M.length) return null; M.forEach(m => m.v = high ? 2 : 1);
      const V = [], voc = new Vocoder([1.2, 0, 0, 0][this.who]);
      for (const f of frames(this.voice, lay(M), 0, 0, { who: this.who, speed: Math.max(1.3, this.speed), lead: 2 })) V.push(f.v);
      turnDown(V[0], 0, .2); const a = new Float32Array(V.length * OUT); V.forEach((v, i) => a.set(v, i * OUT)); return voc.push(a, true);
    }
  }
  return Talk;
})();
export default Talk;
