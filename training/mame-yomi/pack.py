"""学習済みの mame-yomi.bin と build.py で、同じ表から配布データを作る。"""
import argparse
import struct
from pathlib import Path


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


def pack(sections):
    if not {"hdr", "cp", "nc", "mem"} <= sections.keys():
        raise ValueError("mame-yomi の必須セクションがありません")
    sections = {**sections, "var": variant_table()}
    return b"".join(bytes([len(k)]) + k.encode("ascii") + struct.pack("<I", len(v)) + v for k, v in sections.items())


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("src", type=Path)
    parser.add_argument("dst", type=Path)
    args = parser.parse_args()
    args.dst.write_bytes(pack(unpack(args.src.read_bytes())))
