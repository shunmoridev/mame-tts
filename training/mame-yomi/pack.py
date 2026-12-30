"""学習済みの mame-yomi.bin と build.py で、同じ表から配布データを作る。"""
import argparse
import struct
from pathlib import Path

KANA = "".join(chr(c) for c in range(ord("ァ"), ord("ヺ") + 1)) + "ー"


def encode_reading(kana):
    if not kana:
        raise ValueError("空の読みは追加できません")
    return bytes(KANA.index(c) + 1 for c in kana)


def unpack(data):
    sections = {}
    i = 0
    while i < len(data):
        n = data[i]
        if not n or i + n + 5 > len(data):
            raise ValueError("セクションの見出しが不正です")
        name = data[i + 1:i + 1 + n].decode("ascii")
        size, = struct.unpack_from("<I", data, i + 1 + n)
        i += n + 5
        if name in sections or i + size > len(data):
            raise ValueError(f"セクションが不正です: {name}")
        sections[name] = data[i:i + size]
        i += size
    return sections


def variant_table():
    pairs = {}
    for line in Path(__file__).with_name("variants.tsv").read_text(encoding="utf-8").splitlines():
        src, dst = line.split("\t")
        if len(src) != 1 or len(dst) != 1 or src in pairs:
            raise ValueError(f"異体字の対応が不正です: {line}")
        pairs[src] = dst
    if pairs.keys() & set(pairs.values()):
        raise ValueError("異体字の置換先は再置換が不要な字にしてください")
    return b"".join(struct.pack("<II", ord(a), ord(b)) for a, b in sorted(pairs.items()))


def word_table():
    words = {}
    for line in Path(__file__).with_name("lexicon.tsv").read_text(encoding="utf-8").splitlines():
        word, kana, *accent = line.split("\t")
        if not word or word in words or len(accent) > 1:
            raise ValueError(f"語の指定が不正です: {line}")
        key, reading = word.encode("utf-8"), encode_reading(kana)
        fall = int(accent[0]) if accent else 255
        if len(key) > 255 or len(reading) >= 255 or accent and not 0 <= fall <= len(reading):
            raise ValueError(f"語の長さかアクセントが不正です: {line}")
        words[word] = bytes((len(key), len(reading), fall)) + key + reading
    return b"".join(words[w] for w in sorted(words, key=lambda w: (-len(w), w)))


def varint(numbers):
    out = bytearray()
    for x in map(int, numbers):
        while x >= 128:
            out.append(x & 127 | 128)
            x >>= 7
        out.append(x)
    return bytes(out)


def codepoints(data):
    cp = shift = 0
    for b in data:
        cp += (b & 127) << shift
        if b < 128:
            yield cp
            shift = 0
        else:
            shift += 7
    if shift:
        raise ValueError("文字表の末尾が不正です")


def add_fixed(s):
    readings = s["rs"].split(b"\0")
    if readings.pop():
        raise ValueError("読みの終端がありません")
    rows, j = {}, 0
    for cp, flags in zip(codepoints(s["cp"]), s["nc"], strict=True):
        end = j + (flags & 15)
        rows[cp] = flags, s["ri"][j:end], s["rh"][j:end]
        j = end
    if j != len(s["ri"]) or j != len(s["rh"]) or len(rows) != len(s["nc"]):
        raise ValueError("文字表と候補の対応が不正です")

    seen = set()
    for line in Path(__file__).with_name("fixed.tsv").read_text(encoding="utf-8").splitlines():
        c, kana = line.split("\t")
        # ESP32 版は cp に補助面が含まれるとモデル全体を読めない。補助面は word に収録する。
        if len(c) != 1 or not ("\u3400" <= c <= "\u4dbf" or "\u4e00" <= c <= "\u9fff") or c in seen:
            raise ValueError(f"固定読みの文字が不正です: {line}")
        seen.add(c)
        r = encode_reading(kana)
        if r not in readings:
            readings.append(r)
        idx = readings.index(r)
        # 埋め込みなし・候補1件なら既存の埋め込み番号と候補パラメータ位置を消費しない。
        row = 1, bytes([idx & 255]), bytes([idx >> 8])
        if ord(c) in rows and rows[ord(c)] != row:
            raise ValueError(f"既存の文字を上書きできません: {c}")
        rows[ord(c)] = row

    order = sorted(rows)
    s["cp"] = varint(c - prev for c, prev in zip(order, [0] + order))
    s["nc"] = bytes(rows[c][0] for c in order)
    s["ri"] = b"".join(rows[c][1] for c in order)
    s["rh"] = b"".join(rows[c][2] for c in order)
    s["rs"] = b"\0".join(readings) + b"\0"


def pack(sections):
    if not {"hdr", "cp", "nc", "ri", "rh", "rs", "mem"} <= sections.keys():
        raise ValueError("mame-yomi の必須セクションがありません")
    sections = {**sections, "var": variant_table(), "word": word_table()}
    add_fixed(sections)
    return b"".join(bytes([len(k)]) + k.encode("ascii") + struct.pack("<I", len(v)) + v for k, v in sections.items())


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("src", type=Path)
    parser.add_argument("dst", type=Path)
    args = parser.parse_args()
    args.dst.write_bytes(pack(unpack(args.src.read_bytes())))
