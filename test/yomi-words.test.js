import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { load, loadReader } from '../src/index.js';
import Yomi from '../src/mame-yomi.js';

const raw = fs.readFileSync(new URL('../models/mame-yomi.bin', import.meta.url));
const rows = name => fs.readFileSync(new URL('../training/mame-yomi/' + name + '.tsv', import.meta.url), 'utf8')
  .trim().split(/\r?\n/).map(s => s.split('\t'));

test('語の読みはモデルに収録し、語中に句を作らず、各拍から元の語を参照できる', () => {
  const y = Yomi.load(raw), words = rows('lexicon');
  assert.equal([...y.words.values()].flat().length, words.length);
  for (const [text, kana] of words) {
    const out = y.read(text);
    assert.deepEqual(out.map(e => [e.c, e.r, e.from]), [[text, kana, 'word']], text);
    const phrases = Yomi.phrases(out);
    assert.equal(phrases.length, 1);
    assert.equal(phrases[0].src.length, kana.length);
    assert.ok(phrases[0].src.every(e => e === out[0]));
  }
  assert.ok(!y.chars.has('𩸽'));
  assert.equal(y.read('𩸽\u{E0100}々').map(e => e.r).join(''), 'ホッケホッケ');
  assert.deepEqual(y.read('檸檬と水餃子、餃子').map(e => e.c), ['檸檬', 'と', '水餃子', '、', '餃子']);
  assert.ok(!y.read('檸、檬').some(e => e.from === 'word'));
});

test('仮名での推定結果を使い、原文を plan と speak に残す', async () => {
  const speaker = await load(), reader = await loadReader();
  for (const [text, kana] of [
    ['檸檬を買う。', 'レモンを買う。'], ['舛添氏に会う。', 'マスゾエ氏に会う。'],
    ['𩸽定食。', 'ホッケ定食。'], ['𩸽を焼く。', 'ホッケを焼く。'], ['剝す。', 'ハガス。'],
  ]) {
    assert.equal(speaker.kana(text), speaker.kana(kana), text);
    assert.deepEqual(speaker.plan(text), [{ ...speaker.plan(kana)[0], text }], text);
    assert.deepEqual(reader.read_layer1(text), reader.read_layer1(kana), text);
  }
  const text = '𩸽定食。';
  assert.deepEqual(speaker.speak(text).phonemes, [{ ...speaker.speak('ホッケ定食。').phonemes[0], sentence: text }]);
  assert.ok(speaker.stream(text).next().value.length > 0);
});

test('語の長さが変わっても日付や分の位置を保ち、既存の熟字訓や多義語を固定しない', () => {
  const y = Yomi.load(raw), read = text => y.read(text).map(e => e.r).join('');
  assert.equal(read('檸檬を買って10分待つ'), 'レモンヲカッテジュップンマツ');
  assert.equal(read('檸檬を二十日に買う'), 'レモンヲハツカニカウ');
  assert.equal(read('剝した'), 'ハガシタ');
  for (const [text, kana] of [
    ['麺麭', 'パン'], ['百舌鳥', 'モズ'], ['小鳥遊ぶ', 'コトリアソブ'], ['剥離', 'ハクリ'], ['剥がす', 'ハガス'],
  ]) assert.equal(read(text), kana, text);
  assert.ok(!y.read('明後日').some(e => e.from === 'word'));
});

test('固定読みは埋め込みを増やさず、拡張A・補助面も含めて未知漢字の ID を使う', () => {
  const y = Yomi.load(raw);
  for (const [c, kana] of rows('fixed')) {
    assert.equal(y.chars.get(c).id, 0);
    assert.deepEqual(y.chars.get(c).r, [kana]);
    assert.equal(y.read(c)[0].r, kana);
  }
  const context = y.context.bind(y);
  let ids;
  y.context = x => { ids = x; return context(x); };
  y.read('鰆㐂𠀀कΩ');
  assert.deepEqual(ids, [0, 2, 2, 2, 3, y.chars.get('Ω').id, 0]);
});

test('word がないモデル、同じ接頭辞での最長一致、アクセント指定と壊れた語の表', () => {
  const old = Buffer.from(raw);
  for (let i = 0; i < old.length;) {
    const n = old[i];
    if (old.toString('ascii', i + 1, i + n + 1) === 'word') old.write('test', i + 1);
    i += 5 + n + old.readUInt32LE(i + n + 1);
  }
  const model = body => {
    const header = Buffer.from([4, 119, 111, 114, 100, 0, 0, 0, 0]);
    header.writeUInt32LE(body.length, 5);
    return Yomi.load(Buffer.concat([old, header, body]));
  };
  const entry = (word, kana, fall) => Buffer.from([Buffer.byteLength(word), kana.length, fall,
    ...Buffer.from(word), ...[...kana].map(c => c.charCodeAt(0) - 0x30a0)]);
  assert.equal(Yomi.load(old).words.size, 0);
  const long = entry('檸檬水', 'レモンスイ', 3), short = entry('檸檬', 'レモン', 0);
  const y = model(Buffer.concat([long, short]));
  assert.equal(Yomi.mark(y.read('檸檬水、檸檬')), "レモン'スイ_レモン");
  assert.throws(() => model(short.subarray(0, -1)), /語/);
  assert.throws(() => model(entry('檸檬', 'レモン', 4)), /語/);
  assert.throws(() => model(entry('檸檬', 'ア'.repeat(255), 255)), /語/);
  assert.throws(() => model(entry('檸檬', '゠', 0)), /語/);
});
