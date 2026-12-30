import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { load, loadReader, wav } from '../src/index.js';
import Yomi from '../src/mame-yomi.js';
import Voice from '../src/chibi-tts-looped-cnn.js';
import English from '../src/english.js';
import { matmul, multiplier } from '../src/matmul.js';
import noise from './fixtures/noise.js';
const file = f => fs.readFileSync(new URL('../models/' + f, import.meta.url));
const golden = JSON.parse(fs.readFileSync(new URL('./fixtures/golden.json', import.meta.url)));

test('読み、アクセント、音素列が基準と一致する', async () => {
  const Y = await Yomi.load(file('mame-yomi.bin')), E = await English.load(file('english.bin'));
  for (const g of golden) {
    assert.equal(Yomi.mark(Y.read(E.mix(g.text))), g.kana);
    assert.deepEqual(Voice.sentences(Y, g.text, E).map(({ text, ids, pitch }) => ({ text, ids, pitch })), g.sentences.map(({ text, ids, pitch }) => ({ text, ids, pitch })));
  }
});

test('音の長さと大きさが基準と一致する', async () => {
  const K = await Voice.load(file('chibi-tts-looped-cnn.bin'));
  for (const g of golden) for (const s of g.sentences) for (const [voice, want] of s.audio.entries()) {
    const T = want.length / 256, y = K.synth(s, { voice, rnd: { noise: noise(T * 256, 1), phase: noise((2 * T + 7) * 257, 2) } });
    assert.equal(y.length, want.length);
    const rms = Math.sqrt(y.reduce((a, x) => a + x * x, 0) / y.length);
    assert.ok(Math.abs(rms / want.rms - 1) < 1e-3, `${s.text}: ${rms} / ${want.rms}`);
  }
});

test('chibi-runtime と同じ書き方で読み上げ、WAV にできる', async () => {
  const speaker = await load('chibi-tts'), { audio, sampleRate, phonemes } = speaker.speak('こんにちは。元気ですか？', { voice: 'mio' }), b = wav(audio, sampleRate);
  assert.equal(sampleRate, 24000);
  assert.ok(audio.length > 24000 && audio.every(x => Math.abs(x) < 0.99001));
  assert.deepEqual(phonemes.map(p => p.sentence), ['こんにちは。', '元気ですか？']);
  assert.equal(b.length, 44 + audio.length * 2);
  assert.equal(new TextDecoder().decode(b.subarray(0, 4)), 'RIFF');
  for (const [text, options] of [['。、！'], ['はい', { voice: 'だれか' }], ['はい', { voice: 4 }], ['はい', { speed: 0 }], ['はい', { words: [] }], ['はい', { durations: () => [] }]]) assert.throws(() => speaker.speak(text, options));
  await assert.rejects(load('chibi-tts', { reader: {} }));
});

test('読み手は無声化する前の音素を、文末の記号に合わせて返す', async () => {
  const reader = await loadReader(), read = s => reader.read_layer1(s);
  assert.deepEqual(read('好きです。'), { symbols: ['<bos>', 's', 'u', 'k', 'i', 'd', 'e', 's', 'u', '_', '<eos>'], pitch: read('好きです。').pitch });
  assert.deepEqual(['好き?', '好き!」', '好き、', '好き'].map(s => read(s).symbols.at(-2)), ['?', '!', '_', 'i']);
  assert.deepEqual(read('…'), { symbols: [], pitch: [] });
});

test('plan() のアクセント、高さ、長さを変えると、その所だけ変わる', async () => {
  const speaker = await load(), K = await Voice.load(file('chibi-tts-looped-cnn.bin')), [base] = speaker.plan('橋の端で、箸を拾った。');
  assert.deepEqual(base.phrases.map(p => [p.moras.map(m => m.text).join(''), p.accent, p.pause]), [['ハシノ', 2, false], ['ハシデ', 0, true], ['ハシヲ', 1, false], ['ヒロッタ', 0, false]]);
  // 編集なしなら、文章をそのまま渡したときと同じ入力になる
  assert.deepEqual([Voice.encode(base).ids, Voice.encode(base).pitch], [golden[0].sentences[0].ids, golden[0].sentences[0].pitch]);
  assert.ok(!Voice.encode(base).len && !Voice.encode(base).bend);
  const edit = f => { const s = structuredClone(base); f(s.phrases); const e = Voice.encode(JSON.parse(JSON.stringify(s))); const trace = { base: [], frames: [], f0: [] }; K.synth(e, { trace }); return { ...e, ...trace }; }, a = edit(() => {});
  assert.deepEqual(edit(p => { p[0].accent = 1; }).pitch.slice(1, 7), [3, 3, 1, 1, 1, 1]);
  const long = edit(p => { p[0].moras[1].lengths[1] = 2; });   // シの母音
  assert.deepEqual(long.frames.map((n, i) => n - a.frames[i] !== 0 ? i : -1).filter(i => i >= 0), [4]);
  assert.ok(Math.abs(long.frames[4] / a.frames[4] - 2) < .2);
  const high = edit(p => { p[0].moras[1].pitch = 6; });
  assert.ok(Math.abs(high.bend[4][1] - Math.LN2 / 2) < 1e-12 && high.bend[1][1] === 0 && high.bend.slice(8).every(b => b.every(x => x === 0)));
  assert.equal(edit(p => { p[3].moras[0].devoiced = true; }).units[9].whisper, true);
  assert.deepEqual(speaker.moras('はしっこー').map(m => m.text), ['ハ', 'シ', 'ッ', 'コ', 'ー']);
  assert.throws(() => speaker.moras('橋'));
  const bad = f => { const s = structuredClone(base); f(s.phrases[0]); return () => speaker.speak(s); };
  for (const f of [p => { p.accent = 9; }, p => { p.moras[0].pitch = NaN; }, p => { p.moras[0].lengths[0] = 0; }, p => { p.pauseLength = -1; }]) assert.throws(bad(f));
  assert.ok(speaker.speak(base, { pitch: 2, intonation: .5 }).audio.length > 24000);
  assert.ok(speaker.speak(speaker.plan('Good morning.')).audio.length > 12000);
});

const join = parts => { const o = new Float32Array(parts.reduce((n, p) => n + p.length, 0)); let at = 0; for (const p of parts) { o.set(p, at); at += p.length; } return o; };
const gap = (a, b) => { assert.equal(a.length, b.length); return a.reduce((m, x, i) => Math.max(m, Math.abs(x - b[i])), 0); };

test('少しずつ作った音をつなぐと、1文まとめて作った音と一致する', async () => {
  const K = await Voice.load(file('chibi-tts-looped-cnn.bin')), speaker = await load(), [plan, english] = speaker.plan('橋の端で、箸を拾った。Hello! I am a very small voice.');
  const tuned = structuredClone(plan); tuned.phrases[0].accent = 1; tuned.phrases[0].moras[2].pitch = 3; tuned.phrases[1].moras[2].lengths[1] = 2; tuned.phrases[1].pauseLength = 1.5;
  for (const [s, options] of [[plan, { voice: 0 }], [english, { voice: 2, speed: 1.3 }], [tuned, { voice: 1, shift: .1, range: .5, speed: .8 }]]) {
    const e = Voice.encode(s), rnd = { noise: noise(3e5, 1), phase: noise(6e5, 2) }, whole = K.synth(e, { ...options, rnd });
    for (const size of [{}, { first: 1, most: 1 }, { first: 7, most: 13 }]) { const parts = [...K.stream(e, { ...options, rnd, ...size })]; assert.ok(parts.length > 1); assert.ok(gap(join(parts), whole) < 1e-3); }
    const cut = join([...K.stream(e, { ...options, rnd, lead: 5 })]), rest = whole.subarray(whole.length - cut.length);
    assert.ok(cut.length < whole.length && gap(cut.subarray(7 * 256), rest.subarray(7 * 256)) < 1e-3);
  }
});

test('stream() は音が割れず、文章と plan() のどちらも受けとる', async () => {
  const speaker = await load(), text = 'ねえ、本当に？ うそ！ Hello!';
  for (const voice of speaker.voices) for (const input of [text, speaker.plan(text)]) {
    const parts = [...speaker.stream(input, { voice, pitch: 3, intonation: 1.5 })];
    assert.ok(parts.length > 3 && join(parts).every(x => Math.abs(x) <= .99));
  }
  assert.throws(() => speaker.stream('はい', { voice: 'だれか' }));
  assert.throws(() => speaker.stream('。、！').next());
});

test('SIMD の行列積が、JavaScript だけの計算と一致する', () => {
  const mul = multiplier();
  for (const [n, k, m] of [[1, 4, 4], [33, 96, 192], [70, 8, 36], [5, 3, 7]]) {
    const a = noise(n * k, 3), b = noise(k * m, 4); a.fill(0, 0, Math.min(4, k));
    assert.ok(gap(mul(b, k, m)(a, n), matmul(a, n, k, b, m)) < 1e-4);
  }
});

test('日本語の文の中のよく使う英単語と短縮形を、片仮名で読む', () => {
  const E = English.load(file('english.bin'));
  for (const [text, want] of [['The Beatlesの', 'ザ ビートルズの'], ['twoとwhy', 'トゥーとホワイ'], ["it'sとI’mとyou'reとdidn't", 'イッツとアイムとユーアとディドント'], ["Tom'sとwe'llとwell", 'トムズとウィールとウェル'], ['Mr. Whoは', 'ミスター フーは'], ['ITとUSとit', 'ITとUSとイット']]) assert.equal(E.mix(text), want);
});

test('半角片仮名と英語が混じる文は、日本語として全部読む', async () => {
  const speaker = await load(), [half] = speaker.plan('ｺﾝﾆﾁﾊ OK'), [full] = speaker.plan('コンニチハ OK');
  assert.ok(!half.en);
  assert.deepEqual(half.phrases, full.phrases);
  assert.ok(speaker.plan('ＯＫ, thank you.')[0].en);
});

test('英語の plan() は JSON で保存して戻せ、ids と数が合わなければエラーになる', async () => {
  const speaker = await load(), [base] = speaker.plan('Good morning.');
  const length = s => speaker.speak(s, { voice: 'heart' }).audio.length;
  assert.equal(length(JSON.parse(JSON.stringify(base))), length(base));
  for (const text of ['Much confusion.', 'Ok ae yes.']) assert.ok(length(speaker.plan(text)));
  const bad = f => { const s = structuredClone(base); f(s); return () => speaker.speak(s); };
  for (const f of [s => { delete s.ids; delete s.pitch; }, s => { s.pitch.pop(); }, s => { s.ids[1] = 999; }, s => { s.phrases[0].moras.pop(); }, s => { s.phrases[0].moras.push(structuredClone(s.phrases[0].moras[0])); }, s => { s.phrases[1].moras.unshift(s.phrases[0].moras.pop()); }, s => { s.phrases.pop(); }]) assert.throws(bad(f), /編集データ/);
});

test('plan() と moras() の結果を書きかえても、ほかの文の読みは変わらない', async () => {
  const speaker = await load(), read = () => ['はい、キャット。', 'Good morning.'].map(t => [speaker.speak(t).phonemes, speaker.plan(t)]).concat([speaker.moras('ハイキャット')]), before = structuredClone(read());
  const spoil = M => { for (const m of M) { m.phonemes.fill('zz'); m.lengths.fill(9); } };
  for (const t of ['はい、キャット。', 'Good morning.']) for (const s of speaker.plan(t)) for (const p of s.phrases) spoil(p.moras);
  spoil(speaker.moras('ハイキャット'));
  assert.deepEqual(read(), before);
});

const kanas = (speaker, text) => speaker.plan(text).map(s => s.phrases.flatMap(p => p.moras.map(m => m.text)).join(''));
test('数字の間の．と，では文を分けない', async () => {
  const speaker = await load();
  assert.deepEqual(kanas(speaker, '３．１４倍'), ['サンテンイチヨンバイ']);
  assert.deepEqual(kanas(speaker, '終わり．次です'), ['オワリ', 'ツギデス']);
  const texts = speaker.plan('価格は1,234,567円で'.repeat(12) + '。').map(s => s.text);
  assert.ok(texts.length === 1 && !/\d,$/.test(texts[0]));
  const parts = speaker.plan(Array(40).fill('価格は1,234円').join('、') + '。').map(s => s.text);
  assert.ok(parts.length > 1 && parts.every(s => !/\d,$/.test(s)));
});

test('負の数だけ「マイナス」や minus と読む', async () => {
  const speaker = await load(), minus = t => /マイナス|en_M\S* en_AY\S* en_N/.test(kanas(speaker, t).join() + speaker.speak(t).phonemes.map(p => p.text).join());
  for (const t of ['-5度', '−5度', '－５度', '気温は-5度です', '今日は −12.5 度', '（-5）', '気温は-5℃', '今日は、-3.5度', '最低気温は -12 度', '東京 -2度', '差は-3点', '-5 degrees.', 'It is -5 degrees.']) assert.ok(minus(t), t);
  for (const t of ['10-20人', '2024-12-26', '日付は-2024-12-26', '03-1234-5678', '電話03-1234-5678', '第3-5章', '1丁目-2', 'COVID-19の影響', 'Windows-11の設定', '平成-3年', '午後3時-5時', '国道-5号', '10 - 20人', 'pages 10-20.', 'Call 555-1234.']) assert.ok(!minus(t), t);
});

test('度の記号を読む', async () => {
  const speaker = await load();
  for (const [text, want] of [['-5℃', 'マイナスゴド'], ['25℃です', 'ニジュウゴドデス'], ['25 °C', 'ニジュウゴド'], ['36.5°', 'サンジュウロッテンゴド'], ['72℉', 'カシナナジュウニド']]) assert.deepEqual(kanas(speaker, text), [want]);
  const E = English.load(file('english.bin'));
  assert.deepEqual(E.symbols('It is 25°C today.'), E.symbols('It is 25 degrees Celsius today.'));
  assert.deepEqual(E.symbols('It is 72 °F.'), E.symbols('It is 72 degrees Fahrenheit.'));
});

test('英語の文の直後に日本語の文が続くとき、分けてそれぞれの言葉で読む', async () => {
  const speaker = await load(), split = t => speaker.plan(t).map(s => (s.en ? 'en:' : 'ja:') + s.text);
  assert.deepEqual(split('Hello world. 日本語です。'), ['en:Hello world.', 'ja:日本語です。']);
  assert.deepEqual(split('Hello world.日本語です。'), ['en:Hello world.', 'ja:日本語です。']);
  assert.deepEqual(split('He said "yes." 「はい」です。It is 3.14. つぎ'), ['en:He said "yes."', 'ja:「はい」です。', 'en:It is 3.14.', 'ja:つぎ']);
  assert.deepEqual(split('Really? 本当です'), ['en:Really?', 'ja:本当です']);
  for (const t of ['Dr. 田中', 'Prof. 田中です', 'No. 5の部屋', 'Node.jsの設定', 'Node.js の設定', 'U.S. の大統領', 'the U.S. の大統領', '円周率は3.14です', 'Apple Inc. の製品', '東京 Tower. 日本', 'etc. など', '1. はじめに', 'p.m. に']) assert.deepEqual(speaker.plan(t).map(s => s.text), [t], t);
});

test('十日、異体字、JavaScript の内部の名前と同じ単語を正しく読む', async () => {
  const speaker = await load();
  for (const [text, want] of [['5月10日', 'ゴガツトオカ'], ['十日', 'トオカ'], ['二十日', 'ハツカ'], ['20日', 'ハツカ'], ['𠮷野家', 'ヨシノヤ'], ['髙橋', 'タカハシ'], ['山﨑', 'ヤマザキ'], ['constructorを', 'コンストラクターヲ']]) assert.deepEqual(kanas(speaker, text), [want]);
  assert.ok(!speaker.plan('𠮷 OK')[0].en);
});

test('異体字の対応はモデルごとに読み、未知のセクションは読み飛ばす', () => {
  const raw = file('mame-yomi.bin'), tables = new Map();
  for (let i = 0; i < raw.length;) {
    const n = raw[i], end = i + 5 + n + raw.readUInt32LE(i + n + 1);
    tables.set(raw.toString('ascii', i + 1, i + 1 + n), raw.subarray(i, end));
    i = end;
  }
  const pairs = fs.readFileSync(new URL('../training/mame-yomi/variants.tsv', import.meta.url), 'utf8').trim().split(/\r?\n/).map(s => s.split('\t'));
  assert.deepEqual([...Yomi.load(raw).variants], pairs.sort(([a], [b]) => a.codePointAt(0) - b.codePointAt(0)));
  const section = Buffer.from(tables.get('var'));
  tables.delete('var');
  const old = Buffer.concat([...tables.values()]);
  assert.equal(Yomi.mark(Yomi.load(old).read('渡辺さん')), 'ワタナベサン');
  const extra = Buffer.from([1, 120, 2, 0, 0, 0, 1, 2]);
  const i = 8 + pairs.findIndex(([c]) => c === '𠮟') * 8;
  section.writeUInt32LE('吉'.codePointAt(0), i + 4);
  const other = Yomi.load(Buffer.concat([old, extra, section]));
  assert.equal(other.normalizeKanji('𠮟'), '吉');
  assert.equal(Yomi.load(raw).normalizeKanji('𠮟'), '叱');
  assert.throws(() => Yomi.load(Buffer.concat([old, section.subarray(0, -1)])));
});

test('異体字・旧字体を文脈に応じて読み、すでに読める人名の表記を保つ', async () => {
  const speaker = await load();
  for (const [text, base, want] of [
    ['𠮟る', '叱る', 'シカル'], ['𠮟責', '叱責', 'シッセキ'], ['剝がす', '剥がす', 'ハガス'], ['剝離', '剥離', 'ハクリ'],
    ['頰を染める', '頬を染める', 'ホオヲソメル'], ['渡邊', '渡辺', 'ワタナベ'], ['齊藤', '斉藤', 'サイトウ'],
    ['醬油', '醤油', 'ショウユ'], ['祈禱', '祈祷', 'キトウ'], ['噓', '嘘', 'ウソ'], ['體育', '体育', 'タイイク'],
    ['醫療', '医療', 'イリョウ'], ['驛前', '駅前', 'エキマエ'], ['黃色', '黄色', 'キイロ'], ['齒科', '歯科', 'シカ'],
    ['龜田', '亀田', 'カメダ'], ['寫真', '写真', 'シャシン'], ['發表', '発表', 'ハッピョウ'],
  ]) {
    assert.equal(speaker.kana(text), speaker.kana(base), text);
    assert.equal(speaker.kana(text).replace(/['/]/g, ''), want, text);
  }
  const y = Yomi.load(file('mame-yomi.bin'));
  for (const [text, want] of [['渡邉', 'ワタナベ'], ['齋藤', 'サイトウ']]) {
    assert.equal(speaker.kana(text), want);
    assert.equal(y.read(text).map(e => e.c).join(''), text);
  }
});

test('漢字の異体字セレクタで句を切らず、原文と本来の休止を保つ', async () => {
  const speaker = await load(), reader = await loadReader();
  for (const [text, base] of [
    ['渡辺\u{E0101}さん', '渡辺さん'], ['葛\u{E0100}飾区', '葛飾区'], ['葛\uFE00飾区', '葛飾区'],
    ['渡邊\u{E01EF}さん、齊藤さん。', '渡辺さん、斉藤さん。'], ['時\uFE0F々', '時々'],
    ['𠮷\u{E0100}野家', '吉野家'], ['渡辺\uFE00', '渡辺'], ['渡辺\u{E0100}！', '渡辺！'],
  ]) {
    assert.equal(speaker.kana(text), speaker.kana(base), text);
    assert.deepEqual(speaker.plan(text), [{ ...speaker.plan(base)[0], text }], text);
    assert.deepEqual(reader.read_layer1(text), reader.read_layer1(base), text);
  }
  const text = '渡邊\u{E0101}さん。';
  assert.deepEqual(speaker.speak(text).phonemes, [{ ...speaker.speak('渡辺さん。').phonemes[0], sentence: text }]);
});

test('々は補助漢字面も含め、直前の漢字を記号の数だけ繰り返す', () => {
  const y = Yomi.load(file('mame-yomi.bin'));
  for (const [text, want] of [['𩸽々', '𩸽𩸽'], ['𩸽\u{E0100}々々魚', '𩸽𩸽𩸽魚'], ['㐂々', '㐂㐂'], ['時々', '時時'], ['々あ々', '々あ々']])
    assert.deepEqual(y.read(text).map(e => e.c), [...want], text);
});

test('長い1文は、読点で分けた先頭の分だけを読んで話し始める', async () => {
  const Y = await Yomi.load(file('mame-yomi.bin')), E = await English.load(file('english.bin')), text = '羊と遊んで暮して来た村の牧人は、邪悪に対しては人一倍に敏感であった、'.repeat(40) + '。';
  let read = 0; const counted = Object.create(Y, { constructor: { value: Yomi }, read: { value: t => { read += t.length; return Y.read(t); } } });
  const pieces = Voice.each(counted, text, E), first = pieces.next().value;
  assert.ok(first.text.length < 300 && read < 600, `${first.text.length}文字を返すのに${read}文字を読んだ`);
  assert.equal([first, ...pieces].map(s => s.text).join(''), text);
});

test('空の句や拍、知らない文末の記号は、エラーになる', async () => {
  const speaker = await load(), bad = (text, f) => { const [s] = speaker.plan(text); f(s); return () => speaker.speak(s); };
  for (const text of ['はい。', 'Good morning.']) for (const f of [s => { s.phrases = []; }, s => { s.phrases[0].moras = []; }, s => { s.phrases[0].moras[0].phonemes = []; s.phrases[0].moras[0].lengths = []; }]) assert.throws(bad(text, f), /空の/);
  for (const end of ['x', '<bos>', 5]) assert.throws(bad('はい。', s => { s.end = end; }), /end/);
  for (const end of ['_', '?', '!', '']) assert.ok(bad('はい。', s => { s.end = end; })().audio.length);
});

test('範囲の外の値と使えない入力は、合成を始める前にエラーになる', async () => {
  const speaker = await load(), [base] = speaker.plan('はい、どうぞ。');
  for (const speed of [1e-5, .24, 4.1, NaN, '1', null]) assert.throws(() => speaker.speak('はい', { speed }), /speed/);
  for (const speed of [.25, .5, 2, 4]) assert.ok(speaker.speak('はい', { speed }).audio.length);
  const edit = f => { const s = structuredClone(base); f(s.phrases[0]); return () => speaker.speak(s); };
  for (const x of [1e-5, 51]) assert.throws(edit(p => { p.moras[0].lengths[0] = x; }), /lengths/);
  for (const x of [1e-5, 121]) assert.throws(edit(p => { p.pauseLength = x; }), /pauseLength/);
  assert.ok(edit(p => { p.moras[0].lengths[0] = .4 / .011; p.pauseLength = 1.2 / .011; })().audio.length);
  assert.throws(edit(p => { p.moras[0].lengths.pop(); }), /lengths/);
  for (const x of ['zz', '<bos>', 'constructor']) assert.throws(edit(p => { p.moras[0].phonemes[0] = x; }), /音素/);
  for (const x of [null, undefined, 1, {}, [null], ['はい']]) { assert.throws(() => speaker.speak(x), /文字列/); assert.throws(() => speaker.stream(x), /文字列/); }
  for (const f of ['plan', 'kana']) assert.throws(() => speaker[f](null), /文字列/);
  assert.equal(speaker.speak('はい', null).audio.length, speaker.speak('はい').audio.length);
  assert.ok([...speaker.stream('はい', null)].length);
  assert.ok(await load(undefined, null));
});

test('モデルは、大きなバッファの途中を指す配列からも読める', () => {
  for (const [M, name] of [[Yomi, 'mame-yomi.bin'], [Voice, 'chibi-tts-looped-cnn.bin'], [English, 'english.bin']]) {
    const raw = file(name), wide = new Uint8Array(raw.length + 14); wide.set(raw, 7);
    assert.ok(new M(wide.subarray(7, 7 + raw.length)));
  }
});

test('コマンドの --help と -h は使い方を出して正常に終わる', () => {
  const run = (...args) => spawnSync(process.execPath, [fileURLToPath(new URL('../cli.js', import.meta.url)), ...args], { encoding: 'utf8' });
  for (const flag of ['--help', '-h']) { const r = run(flag); assert.equal(r.status, 0); assert.match(r.stdout, /使い方/); assert.equal(r.stderr, ''); }
  assert.equal(run().status, 1);
  assert.match(run('はい', '--kana').stdout, /ハ'?イ/);
  for (const [flag, value] of [['--voice', 'だれか'], ['--speed', '0'], ['--speed', 'x']]) { const r = run('はい', '--kana', flag, value); assert.equal(r.status, 1, value); assert.equal(r.stdout, ''); }
});

const kanji = n => (n >= 10 ? (n >= 20 ? '一二三四五'[Math.floor(n / 10) - 1] : '') + '十' : '') + (n % 10 ? '一二三四五六七八九'[n % 10 - 1] : '');
const ONES = ['', 'イチ', 'ニ', 'サン', 'ヨン', 'ゴ', 'ロク', 'ナナ', 'ハチ', 'キュウ'], tens = n => n < 10 ? '' : (n < 20 ? '' : ONES[Math.floor(n / 10)]) + 'ジュウ';

test('1〜31日と1〜59分を、算用数字でも漢数字でも、月や時の後でも正しく読む', () => {
  const Y = Yomi.load(file('mame-yomi.bin')), read = t => Y.read(t).map(e => e.r).join('');
  const DAY = ['', 'イチニチ', 'フツカ', 'ミッカ', 'ヨッカ', 'イツカ', 'ムイカ', 'ナノカ', 'ヨウカ', 'ココノカ', 'トオカ'], SINO = { 7: 'シチ', 9: 'ク' };
  const day = n => DAY[n] ?? (n === 20 ? 'ハツカ' : n % 10 === 4 ? tens(n) + 'ヨッカ' : tens(n) + (SINO[n % 10] ?? ONES[n % 10]) + 'ニチ');
  const MINUTE = ['', 'イップン', 'ニフン', 'サンプン', 'ヨンプン', 'ゴフン', 'ロップン', 'ナナフン', 'ハップン', 'キュウフン'], minute = n => n % 10 ? tens(n) + MINUTE[n % 10] : tens(n).slice(0, -3) + 'ジュップン';
  const MONTH = ['', 'イチ', 'ニ', 'サン', 'シ', 'ゴ', 'ロク', 'シチ', 'ハチ', 'ク', 'ジュウ', 'ジュウイチ', 'ジュウニ'];
  const HOUR = ['', 'イチ', 'ニ', 'サン', 'ヨ', 'ゴ', 'ロク', 'シチ', 'ハチ', 'ク'], hour = h => h === 20 ? 'ニジュウ' : tens(h) + HOUR[h % 10];
  for (const f of [String, kanji]) {
    for (let n = 1; n <= 31; n++) {
      assert.equal(read(`${f(n)}日`), day(n)); assert.equal(read(`${f(n)}日間`), day(n) + 'カン'); assert.equal(read(`締め切りは${f(n)}日です`), `シメキリワ${day(n)}デス`);
      for (let m = 1; m <= 12; m++) assert.equal(read(`${f(m)}月${f(n)}日`), MONTH[m] + 'ガツ' + (n === 1 ? 'ツイタチ' : day(n)));
    }
    for (let n = 1; n <= 59; n++) {
      if (f === String || n !== 10) assert.equal(read(`${f(n)}分`), minute(n));
      assert.equal(read(`${f(n)}分間`), minute(n) + 'カン'); assert.equal(read(`${f(n)}分後です`), minute(n) + 'ゴデス'); assert.equal(read(`あと${f(n)}分です`), `アト${minute(n)}デス`);
      for (let h = 1; h <= 24; h++) assert.equal(read(`${f(h)}時${f(n)}分`), `${hour(h)}ジ${minute(n)}`);
    }
  }
});

test('時間ではない「分」と、日付ではない「日」はそのまま読む', async () => {
  const speaker = await load();
  for (const [text, want] of [['3分の1', 'サンブンノイチ'], ['4分の3', 'ヨンブンノサン'], ['三分の一', 'サンブンノイチ'], ['十分です', 'ジュウブンデス'], ['三分咲き', 'サンブザキ'], ['五分五分', 'ゴブゴブ'], ['3割5分', 'サンワリゴブ'], ['3人分', 'サンニンブン'], ['3分から', 'サンプンカラ'], ['3分しか', 'サンプンシカ'], ['3分30秒', 'サンプンサンジュウビョウ'], ['三日月', 'ミカヅキ'], ['二日間に合わない', 'フツカマニアワナイ'], ['五分五分の勝負', 'ゴブゴブノショウブ'], ['03-1234-5678', 'ゼロサンイチニーサンヨンゴーロクナナハチ']])
    assert.equal(speaker.kana(text).replace(/['/]/g, ''), want, text);
});

test('よく使う言葉を、前後が変わっても正しく読む', async () => {
  const speaker = await load();
  for (const [text, want] of [['新入社員', 'シンニュウシャイン'], ['今年の新入社員が', 'コトシノシンニュウシャインガ'], ['新入りの', 'シンイリノ'], ['飲み会', 'ノミカイ'], ['今日の飲み会は', 'キョウノノミカイワ'], ['飲み会う', 'ノミアウ'], ['歩道橋を渡る', 'ホドウキョウヲワタル']]) assert.equal(speaker.kana(text).replace(/['/]/g, ''), want, text);
});

test('単位、分数、数式を読む', async () => {
  const speaker = await load();
  for (const [text, want] of [['5cm', 'ゴセンチメートル'], ['3kg', 'サンキログラム'], ['60km/hで', 'ロクジュッキロメートルマイジデ'], ['1/3', 'サンブンノイチ'], ['1+1=2', 'イチプラスイチイコールニ'], ['3-1=2', 'サンマイナスイチイコールニ']])
    assert.equal(speaker.kana(text).replace(/['/]/g, ''), want, text);
  for (const text of ['1/3(金)', '2026/1/3', '5/3']) assert.doesNotMatch(speaker.kana(text), /ブンノ|ブ'ンノ/, text);
  assert.match(speaker.kana('5Gと3M'), /ジー.*エム/);
  const E = English.load(file('english.bin'));
  assert.deepEqual(E.symbols('It is 5 km away.'), E.symbols('It is 5 kilometers away.'));
});

test('長い英単語は、1語としての計算に上限がある', () => {
  const E = English.load(file('english.bin')), word = E.word; let longest = 0;
  E.word = function (t, kana) { longest = Math.max(longest, t.length); return word.call(this, t, kana); };
  for (const t of ['a'.repeat(5000), 'abcdefghij'.repeat(500)]) { assert.ok(E.symbols(t).ids.length > 2); assert.ok(E.mix(`これは${t}です`).length > 5); }
  assert.ok(longest <= 45, `${longest}文字`);
});
