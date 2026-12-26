# JSUT での採点

mame-yomi の読みとアクセントの正解率を測るプログラムです。JSUT の文とラベルは CC BY-SA 4.0 なので、このリポジトリには入れていません。

## 定義

- **試験の文**: JSUT の basic5000 のうち、chibi-yomi の `evalsets.jsut()` が決まった乱数の種で選ぶ1,000文です。正解には [jsut-label](https://github.com/sarulab-speech/jsut-label) の人手のラベルを使います。
- **読み**: 文全体の拍の並びが正解と一致した文の割合です。長音の書き方の違いは、比べる前にそろえます。
- **アクセント型**: mame-yomi と Haqumei の両方が正しく読んだ文のうち、両者と正解の句の区切りが同じ句で、拍の高低が正解と一致した割合です。

## 結果

2026年12月26日に測りました。

| モデル | 読み | アクセント型 |
|---|---|---|
| mame-yomi | 796/1,000 = 79.6% | 81.2% |
| Haqumei 0.12.4 | 853/1,000 = 85.3% | 85.8% |

アクセント型は、782文の3,845句で測った値です。

mame-yomi では「新入社員」「飲み会」「歩道橋」の読みを規則で決めています。試験の文にはこのうち「飲み会」が1文に出てきて、規則がないと読みは795/1,000です。

## 手順

Python 3.12 と Node.js で動かしました。このフォルダで実行します。

```sh
git clone https://github.com/simulacra-inc/chibi-yomi
git -C chibi-yomi checkout 14a55e047fb4457ca527c20e04637280786b8268
git clone https://github.com/sarulab-speech/jsut-label
git -C jsut-label checkout 1978271ca6212e1ea742da8f149160f5679e8971
pip install haqumei==0.12.4 numpy
python rows.py
node read.mjs
python score.py
```
