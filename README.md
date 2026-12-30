# mame-tts

日本語・英語に対応した軽量TTSエンジンです。

G2P、音響モデル、ボコーダー、推論ランタイムを含めて約637 KBで、外部ライブラリに依存せず、ブラウザおよびNode.js上で動作します。

*A lightweight Japanese and English text-to-speech engine (~637 KB) that generates 24 kHz audio from text without runtime dependencies. The acoustic model is an unofficial derivative of chibi-tts (Apache-2.0) and is not affiliated with the authors of chibi-tts. See [NOTICE](NOTICE) and [docs/DATA.md](docs/DATA.md) for attribution and training data sources.*

> mame-ttsは、Kizuna Intelligenceさんの「MameTTS」とは別のプロジェクトです。
>
> *mame-tts and Kizuna Intelligence’s MameTTS are separate projects.*

**[デモ / Live demo](https://shunmoridev.github.io/mame-tts/demo/)**

## Features

- モデル・推論ランタイムを含めて約637 KB
- 低遅延ストリーミング音声合成（TTFA：約80 ms）
- 日本語・英語対応
- 4種類の音声（yamato / mio / heart / michael）
- モーラ単位のアクセント・ピッチ・音素継続長の編集
- WebAssembly SIMDによる推論の高速化
- ブラウザ・Node.js対応
- 実行時の外部依存なし

### Model Size

| Component | Description | Parameters | Size |
|---|---|---:|---:|
| [mame-yomi](docs/mame-yomi.md) | 日本語G2P・アクセント推定 | 0.63M + 例外辞書 | 253,365 B |
| chibi-tts-looped-cnn | 音響モデル | 0.38M | 201,735 B |
| english | 英語G2P・カタカナ読み推定 | 0.31M + 例外辞書 | 107,459 B |
| Runtime | 推論・波形合成 | — | 約74 KB |
| **Total** | | | **約637 KB** |

モデルの重みは[Hugging Face](https://huggingface.co/shunmoridev/mame-tts)にも置いてあります。

## Concept

[chibi-tts](https://github.com/simulacra-inc/chibi-tts) を使ったことをきっかけに、TTSエンジンをどこまで小型化できるか興味を持ち、開発を始めました。

音響パラメータの構成とボコーダーはchibi-ttsを踏襲し、知識蒸留と重み共有によって、音響モデルのパラメータ数を4.53Mから0.38Mに削減し、重みを4bitで量子化しています。

日本語G2Pには、独自に学習した小型モデル mame-yomi を使用しています。mame-yomiは[chibi-yomi](https://huggingface.co/simulacra-inc/chibi-yomi)の圧縮モデルではありません。ただし、英単語のカタカナ読みの学習にはchibi-yomiの単語表を使用しています。

小型化に伴い、日本語の読みの正解率はchibi-yomiの83.5%に対して79.6%となっています。読みの精度を優先する場合は、chibi-ttsの利用も検討してください。

## Lineage

![Model lineage](docs/images/lineage.svg)

音響モデルの **chibi-tts-looped-cnn** は、chibi-ttsから知識蒸留を行った非公式の派生モデルです。
モデル名のlooped-cnnは、畳み込みブロックを反復適用する重み共有型CNNアーキテクチャに由来します。

## Architecture

音声合成は、以下の3段階で構成されています。

1. **G2P（mame-yomi / english）**

   入力テキストを音素列に変換します。日本語では文脈に基づく読みとアクセントの推定を行い、例外辞書と、日付や時刻などの規則によって補正します。

2. **Acoustic Model（chibi-tts-looped-cnn）**

   音素列から音素継続長と、約10 msごとの135次元の音響パラメータを推定します。

3. **Source-Filter Vocoder**

   音響パラメータから信号処理によって音声波形を生成します。ボコーダーの構成および音響パラメータの定義はchibi-ttsを踏襲しています。

### Model Compression

| Method | Description |
|---|---|
| Knowledge Distillation | 教師モデルが出力する135次元の音響パラメータと音素継続長を直接回帰 |
| Looped CNN | 同一の畳み込みブロックを反復適用し、パラメータ数を維持したまま受容野を拡大 |
| 4-bit Quantization | 音響モデルの重みを4bitで量子化 |
| Source-Filter Vocoder | 学習済みパラメータを必要としない信号処理ベースの波形合成 |
| Neural G2P | 形態素解析器を使用せず、小型CNNと11,459件のハッシュベースの例外辞書で読み・アクセントを推定し、日付や時刻などは規則で補正 |

### Streaming Synthesis

音響モデルには局所的な受容野を持つCNNを採用しており、入力系列全体の処理を待たずに音声を生成できます。

各推論処理の先読み範囲は以下のとおりです。

| Component | Lookahead |
|---|---|
| 音響パラメータ推定 | 48フレーム（約0.5秒） |
| 音素継続長推定 | 18音素 |
| 日本語G2P | 文単位（300文字を超える場合は読点で分割） |

生成済みの音響フレームは順次波形へ変換されます。音量調整と先頭の無音区間を除き、一括合成とストリーミング合成の出力は数値計算上の誤差の範囲で一致します。

また、WebAssembly SIMDによる行列積の高速化により、文単位の合成時間を約半分に短縮しています。

先頭の無音区間についてもトリミングを行い、約160 msから約60 msに短縮しています。

実測結果は[Time to First Audio](#time-to-first-audio)を参照してください。

## Installation

```sh
npm install github:shunmoridev/mame-tts
```

リポジトリを取得して使う場合は、以下のとおりです。

```sh
git clone https://github.com/shunmoridev/mame-tts.git
npm install ./mame-tts
```

## Usage

### Demo

ブラウザで <https://shunmoridev.github.io/mame-tts/demo/> を開いてください。

デモでは以下の機能を利用できます。

| Mode | Description |
|---|---|
| [読む](https://shunmoridev.github.io/mame-tts/demo/#read) | 入力テキストのストリーミング音声合成 |
| [打つ](https://shunmoridev.github.io/mame-tts/demo/#type) | 日本語入力の変換確定に合わせた音声合成 |
| [調声](https://shunmoridev.github.io/mame-tts/demo/#tune) | アクセント・ピッチ・音素継続長の編集 |

手元で動かす場合は、リポジトリのルートディレクトリでHTTPサーバーを起動し、<http://localhost:8000/demo/> を開いてください。

```sh
python -m http.server 8000
```

### Streaming

```js
import { load } from "mame-tts";

const speaker = await load();
const ctx = new AudioContext();

let at = 0;

for (const audio of speaker.stream(
  "こんにちは。今日はいい天気ですね。",
  { voice: "mio", speed: 1 }
)) {
  const node = ctx.createBufferSource();

  node.buffer = ctx.createBuffer(
    1, audio.length, speaker.sampleRate
  );

  node.buffer.copyToChannel(audio, 0);
  node.connect(ctx.destination);

  node.start(at = Math.max(at, ctx.currentTime));
  at += node.buffer.duration;

  await new Promise(r => setTimeout(r));
}
```

`stream()` は24 kHz、モノラルの音声データを `Float32Array` として順次返します。

ストリーミング合成では音声全体を用いた音量の正規化ができないため、`speak()` の0.8倍のゲインを適用し、ピークを抑制しています。

ブラウザで利用する場合は、UIスレッドのブロッキングを避けるため、Web Worker上での実行を推奨します。

実装例：[demo/work.js](demo/work.js)

### Batch Synthesis

音声ファイルへの保存など、音声データ全体が必要な場合は `speak()` を使用します。

```js
const { audio, sampleRate } = speaker.speak(
  "こんにちは。",
  { voice: "mio", speed: 1 }
);
```

### Voices

以下の4種類の音声を利用できます。

| Voice | |
|---|---|
| `yamato` | Default |
| `mio` | |
| `heart` | |
| `michael` | |

英語のみで構成された文は英語の発音で合成します。日本語文中の英単語はカタカナ読みになります。

### Prosody Editing

`plan()` を使用すると、音声合成前のアクセント、ピッチ、音素継続長を編集できます。

編集したデータは `stream()` または `speak()` に渡して合成します。

```js
const [s] = speaker.plan("橋の端で、箸を拾った。");

// アクセント核を1モーラ目に設定（0は平板型）
s.phrases[0].accent = 1;

// 3モーラ目のピッチを3半音上げる
s.phrases[0].moras[2].pitch = 3;

// 3モーラ目の母音の継続長を1.5倍にする
s.phrases[0].moras[2].lengths[1] = 1.5;

const { audio } = speaker.speak(s);
```

音声全体のピッチと抑揚は、`stream()` および `speak()` の `pitch`（半音）と `intonation`（倍率）で調整できます。

英語ではピッチと音素継続長の編集に対応しています。

### CLI

Node.js 20.12以降で、WAVファイルの生成および読みの確認ができます。

```sh
node cli.js "橋の端で、箸を拾った。" -o out.wav --voice mio

node cli.js --kana "今日はいい天気ですね。"
```

### Bundler Support

モデルファイルは `import.meta.url` を基準とした相対URLで読み込みます。

```js
new URL("../models/....bin", import.meta.url)
```

- **Vite 8**: 追加設定なしで利用可能
- **esbuild**: モデルファイルは自動でコピーされないため、出力先から見て `../models/` に配置してください

## Benchmark

### G2P Accuracy

JSUTコーパスの1,000文を対象に、日本語の読みとアクセント型の正解率を測定しました。

- **Reading Accuracy**: 文全体の読みが一致した文の割合。長音の書き方の違いは、比べる前にそろえています
- **Accent Accuracy**: mame-yomiとHaqumeiの両方が読みを正解した782文のうち、句の区切りも両者と正解で一致した3,845句について、拍の高低が正解と一致した割合

| Model | Reading | Accent | Size |
|---|---:|---:|---:|
| **mame-yomi** | 79.6% | 81.2% | **0.25 MB** |
| chibi-yomi（公表値） | 83.5% | 85.6% | 6.8 MB |
| Haqumei（教師） | 85.3% | 85.8% | 辞書 約104 MB |

アクセント型は、mame-yomiとHaqumeiを同じ句で測っています。chibi-yomiの公表値は、対象の文と句が異なります。

評価方法および評価スクリプト：[eval/jsut/](eval/jsut/)

### Time to First Audio

TTFA（Time to First Audio）は、テキストの入力から最初の発声までの時間です。推論時間に加え、音声波形の先頭に含まれる無音区間を計測値に含めています。

**Environment**

| | |
|---|---|
| CPU | AMD Ryzen 9 9900X |
| Runtime | Node.js 26 |
| Input | 日本語69文字 |
| Iterations | 15 |
| Method | ウォームアップ後の中央値 |

| Model | API | TTFA |
|---|---|---:|
| **mame-tts** | `stream()` | **約80 ms** |
| chibi-tts | `speak()` | 約580 ms |

mame-ttsの計測値には、先頭無音区間のトリミングによる短縮が含まれています。トリミングを無効にした場合のTTFAは約170 msです。

#### Long Text

読点・カンマを含む長文でのTTFAは以下のとおりです。

| Language | Input Length | TTFA |
|---|---:|---:|
| 日本語 | 約680文字 | 約90 ms |
| 日本語 | 約2,000文字 | 約100 ms |
| 英語 | 約700文字 | 約160 ms |
| 英語 | 約2,000文字 | 約180 ms |

読点・カンマを含まない長文では、G2Pの処理範囲が大きくなるため、TTFAが増加します。

### Real-Time Factor

RTF（Real-Time Factor）は、音声の合成時間を生成された音声の長さで割った値です。1.0未満であれば、実時間より高速に合成できることを示します。

TTFAと同じ実行環境で、`speak()` による一括合成を測定しました。

| Model | 31文字 | 69文字 |
|---|---:|---:|
| mame-tts | 0.025（約41x） | 0.022（約45x） |
| chibi-tts | 0.022（約45x） | 0.035（約28x） |

## Limitations

- 日本語の同形異音語、低頻度語、人名などでは、読みを誤る場合があります。
- 英語の低頻度語や固有名詞では、発音を誤る場合があります。
- 英語の同形異音語（read、lead、live、close、windなど）について、文脈に基づく発音の選択には対応していません。
- 一部の英語の略語（Dec.、etc.など）の展開には対応していません。Mr.、Dr.など一部の略語には対応しています。
- é、üなどのダイアクリティカルマークを含む文字は、欠落または意図しない位置で分割される場合があります。
- 日本語・英語以外の文字体系（ハングル、キリル文字など）には対応していません。
- `heart`、`michael` の学習データには日本語音声が含まれていません。日本語の合成は可能ですが、日本語音声としての学習は行っていません。

## Development

### Test

```sh
npm test
```

### Training

学習スクリプトおよび学習データの詳細は以下を参照してください。

- [training/](training/) — 学習スクリプト
- [docs/DATA.md](docs/DATA.md) — 学習データおよび出典
- [eval/jsut/](eval/jsut/) — 日本語G2Pの評価スクリプト

## Related Work

### [chibi-tts for ESP32](https://github.com/Corvelis/chibi-tts-esp32)

chibi-ttsの音響パラメータを319,943パラメータの全結合デコーダーに蒸留したESP32向けTTS実装（Apache-2.0）。

G2Pと音素継続長の予測にはchibi-tts側の実装を使用しています。chibi-tts-looped-cnnでは、音素継続長の予測も含めて小型モデルに置き換えています。

### [Depth through recurrence](https://arxiv.org/abs/2609.29768)

Ai et al., 2026.

Transformerの層を反復適用することで、TTSモデルのパラメータ数を削減する手法についての研究です。

mame-yomiおよびchibi-tts-looped-cnnでも重み共有による小型化を行っていますが、TransformerではなくCNNを採用しています。

## License

[Apache License 2.0](LICENSE)

chibi-ttsおよびtiny-vocaから利用した実装、変更内容、クレジットについては[NOTICE](NOTICE)を参照してください。

### Voice Model Provenance

日本語の音響モデルはchibi-ttsから知識蒸留を行ったものです。

chibi-ttsの日本語音声には、[Irodori-TTS v4.1-Small](https://huggingface.co/Aratako/Irodori-TTS-v4.1-Small)（MIT）が生成した合成音声が学習データとして使用されています。

Irodori-TTSのモデルカードでは、学習元の音声データの内訳は公開されていません。2026年12月25日時点で、派生元の[v4-Small](https://huggingface.co/Aratako/Irodori-TTS-v4-Small)のモデルカードについても同様であることを確認しています。

商用利用を検討する場合は、これらの学習データの出所も考慮したうえで、利用者自身で判断してください。

学習データの詳細：[docs/DATA.md](docs/DATA.md)

### Responsible Use

Irodori-TTSのモデルカードに記載されている倫理上の利用方針を踏まえ、mame-ttsについても以下の利用を控えていただくようお願いします。

- 本人の明確な同意を得ない、実在人物の声の模倣やなりすまし
- 欺瞞を目的としたディープフェイクの生成
- 合成音声を用いた偽情報の拡散

生成音声が意図せず実在人物の声に類似する可能性があることにも留意してください。生成物を法令に沿って使用する責任は利用者にあります。

本節はApache License 2.0に追加のライセンス条件を設けるものではありません。

## Acknowledgements

本プロジェクトは、以下のプロジェクトの成果を利用・参照しています。

- [tiny-voca](https://github.com/n4ze3m/tiny-voca) — chibi-ttsの出発点となった英語TTS
- [chibi-tts](https://github.com/simulacra-inc/chibi-tts) — 音響モデルの教師モデルおよびボコーダー
- [chibi-yomi](https://huggingface.co/simulacra-inc/chibi-yomi) — 英単語のカタカナ読みの学習データ
- [Haqumei](https://github.com/o24s/haqumei) — 日本語G2Pの教師モデル
- [Irodori-TTS](https://huggingface.co/Aratako/Irodori-TTS-v4.1-Small) — 日本語音声の学習データの系譜
- [Kokoro-82M](https://huggingface.co/hexgrad/Kokoro-82M) — 英語音声の教師モデル
- [CMUdict](https://github.com/cmusphinx/cmudict) — 英語の発音の学習データ
- [VOICEVOX](https://voicevox.hiroshiba.jp/) — 調声UIの設計の参考（コード・素材の利用なし）

各プロジェクトの開発者に感謝します。

詳細なクレジットおよび出典は[NOTICE](NOTICE)と[docs/DATA.md](docs/DATA.md)に記載しています。

### Related Projects

mame-ttsの公開後、さまざまな環境への移植や、音声合成のさらなる小型化に取り組むプロジェクトから、多くの刺激を受けています。

- [mame-tts-esp32](https://github.com/kyoro/mame-tts-esp32) — kyoro
- [chimame-tts](https://github.com/global-llumination/chimame-tts) — global-llumination
- [kome-tts](https://github.com/satoru-net/kome-tts) — satoru-net
- [awa-tts](https://github.com/sizumita/awa-tts) — sizumita

各プロジェクトの開発者の皆さんに感謝します。
