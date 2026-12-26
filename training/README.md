# 学習プログラム

配布しているモデルの学習に使ったものです。学習データは含まないため、そのままでは再現できません。PyTorch と CUDA の使える GPU が必要です。

## chibi-tts-looped-cnn/（声と英語の発音）

- 手本の chibi-tts を、`chibi_tts` として import できるようにします。もとはコミット `47ea0989af8c150f4d9bbac10f695aba43556ead` で、`text.py` の音素の一覧の最後に英語の40種類（`en_AA` など、`eng.py` の記号）を足しています。
- 手本の重み（chibi-tts-small 0.1.0 の `config.json` と `model.safetensors`）を `teacher/` に置きます。
- 日本語の音素列を `tok/tok_train.npz` と `tok_val.npz` に置きます。`i` は音素番号、`p` はピッチ（0〜3）を全文つなげた uint8、`n` は各文の長さの int16 です。
- 英語の文を1行に1つ書いた `sents.txt`、CMUdict の `cmudict.dict`、[Kokoro](https://github.com/hexgrad/kokoro) の `model.py` などを入れた `kk/` を置きます。

```sh
cd chibi-tts-looped-cnn
python en_data.py 14000 0 1
python train.py '{"jobs": [{"name": "e144", "steps": 70000}]}'
python pack.py out/e144.pt ../../models/chibi-tts-looped-cnn.bin
```

`en_data.py` が英語の音声を作り、`train.py` が chibi-tts に英語を足してから小さなモデルへ蒸留します。`chibi-tts-looped-cnn.bin` は、RTX 5090 で約3時間半学習したものです。詰め直すと、環境による丸めの差で、ごく一部の重みが配布版と1段ずれることがあります。

英語の発音 `english.bin` は、次の手順で作ります。`cmudict.dict` のほかに、chibi-yomi の `words.tsv` を置きます。単語の頻度表 `freq_cc0.txt` は、Common Voice の CC0 の文から `count_freq.py` で作ったものです。`ktest.json` は、片仮名の正解率を測るために学習から外した600語です。

```sh
python align.py
python g2p.py g176cc0 32000 '{"d": 176}'
python pack_en.py out/g176cc0.pt 8000 ../../models/english.bin
```

学習は RTX 5090 で約20分です。詰め直すと、環境による計算の丸めで、例外表の数件が配布版と変わることがあります。

## mame-yomi/（読み）

- `data/` に独自形式の学習データを、`tab.json` に文字と読み候補の表を用意します。`data/wd_skip.npy` は、単語データの各字について、例外表に使わない語（wordfreq にしかない語）を真とした配列です。どちらもこのリポジトリには含みません。
- `train.py` が文脈を読むネットワークを学習し、`build.py` がそれに例外表を足して1つのファイルに詰めます。`build.py` は CPU で動きます。

```sh
cd mame-yomi
python train.py
python build.py runs/mame_yomi.pt v4 tab.json ../../models/mame-yomi.bin
```

`mame-yomi.bin` は、この構成を RTX 5090 で約57分学習したものです。同じ重みから `build.py` で作り直すと、ネットワークと文字の表は配布版と完全に一致します。例外表は、CPU の計算の丸めなどで数件だけ変わることがあります（配布版は11,459件）。
