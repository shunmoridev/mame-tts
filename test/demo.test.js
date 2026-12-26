import test from 'node:test';
import assert from 'node:assert/strict';
import { touch, arrive, fresh, Later } from '../demo/rev.js';
import { usable } from '../demo/saved.js';
import { load } from '../src/index.js';

test('調声: 直した後の音ができるまで、古い音は使わず、できたら1度だけ保存する', () => {
  const s = {}, t = {}, later = new Later(), saved = [], job = () => saved.push([s.b, t.b]);
  arrive(s, touch(s), 's1'); arrive(t, touch(t), 't1');
  assert.ok(fresh(s) && later.ask([s, t], job));
  const old = touch(s), now = touch(s);
  assert.ok(!fresh(s) && !later.ask([s, t], job));
  assert.equal(arrive(s, old, 's2'), false);
  assert.ok(!later.check() && s.b === 's1');
  assert.ok(arrive(s, now, 's3') && later.check() && !later.check());
  assert.deepEqual(saved, [['s1', 't1'], ['s3', 't1']]);
  touch(t); later.ask([t], job); later.cancel(); arrive(t, t.rev, 't2');
  assert.ok(!later.check() && saved.length === 2);
});

test('調声: ブラウザに残した続きは、壊れていれば使わない', async () => {
  const o = { speed: 1, shift: 0, range: 1 }, good = { text: 'はい。Hello there.', last: 'はい。Hello there.', voice: '1', live: true, cur: 1, tab: 2, S: (await load()).plan('はい。Hello there.').map(s => ({ s, s0: s, o, o0: o })) };
  assert.ok(usable(good));
  const bad = f => { const q = structuredClone(good); f(q); return q; };
  for (const q of [null, 1, 'x', [], {}, { S: [{}] }, { S: [1] }]) assert.equal(usable(q), false);
  for (const f of [q => { delete q.S[0].s; }, q => { delete q.S[0].s.phrases; }, q => { q.S[1].s0 = null; }, q => { q.S[0].s.phrases[0].moras = {}; }, q => { q.S[0].s.phrases[0].accent = 99; }, q => { q.S[0].o = {}; }, q => { q.S[0].o.speed = 0; }, q => { q.S = []; }, q => { q.S = { length: 2 }; }, q => { q.voice = '9'; }, q => { q.tab = 5; }, q => { q.cur = -1; }, q => { delete q.text; }]) assert.equal(usable(bad(f)), false, String(f));
});

test('読む: 設定を変えると保存できなくなり、止めている間は合成を休む', async () => {
  const make = () => ({ value: '', textContent: '', disabled: false, scrollTop: 0, clientHeight: 0, offsetTop: 0, offsetHeight: 0, children: [], hear: {}, style: { setProperty() {} }, classList: { add() {}, remove() {} }, append(...x) { this.children.push(...x); }, replaceChildren() { this.children = []; }, addEventListener(k, f) { this.hear[k] = f; } });
  const page = new Map(), sent = []; let worker;
  const $ = i => { if (!page.has(i)) page.set(i, make()); return page.get(i); };
  const node = () => ({ connect() {}, start() {}, stop() {} });
  const old = globalThis.setInterval;
  Object.assign(globalThis, {
    document: { getElementById: $, createElement: make }, requestAnimationFrame: () => 0, cancelAnimationFrame() {}, setInterval: () => 0,
    Worker: class { constructor() { worker = this; } postMessage(d) { sent.push(d); } },
    AudioContext: class { constructor() { this.currentTime = 0; this.state = 'running'; } createBuffer() { return { copyToChannel() {} }; } createBufferSource() { return node(); } },
  });
  $('read-t').value = 'はい。'; $('read-voice').value = '0'; $('read-speed').value = '1';
  const read = await import('../demo/read.js'); globalThis.setInterval = old; read.start(() => {});
  const save = $('read-save'), answer = d => worker.onmessage({ data: { to: 'read', id: sent.findLast(m => m.text).id, ...d } });
  assert.ok(save.disabled);
  $('read-go').onclick(); assert.equal(sent.at(-1).hold, false);
  answer({ i: 0, text: 'はい。', kana: 'ハイ' }); answer({ i: 0, audio: new Float32Array(2400).fill(.1), ms: 1 });
  $('read-go').onclick(); assert.equal(sent.at(-1).hold, true); assert.equal($('read-go').textContent, '続きから読む');
  read.enter(); assert.equal(sent.at(-1).hold, true);
  $('read-go').onclick(); assert.equal(sent.at(-1).hold, false); assert.equal(sent.filter(m => m.text).length, 1);
  answer({ end: true }); assert.ok(!save.disabled);
  for (const [id, value] of [['t', 'いいえ。'], ['voice', '1'], ['speed', '1.2']]) {
    const e = $('read-' + id), before = e.value;
    e.value = value; e.hear.input(); assert.ok(save.disabled, id);
    e.value = before; e.hear.input(); assert.ok(!save.disabled, id);
  }
});
