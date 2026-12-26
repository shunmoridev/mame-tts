"""学習した重みに例外表を足し、配布用の mame-yomi.bin に詰める。

  python build.py runs/mame_yomi.pt v4 tab.json ../../models/mame-yomi.bin
"""
import collections
import json
import math
import os
import struct
import sys
import time

import numpy as np
import torch

# train は読み込むと作業フォルダを変えるので、先に絶対パスにする
SRC, TAB, DST = map(os.path.abspath, (sys.argv[1], sys.argv[3], sys.argv[4]))
DATA = sys.argv[2]
import train  # noqa: E402

U = np.uint64
M = U(0x9E3779B97F4A7C15)
# 例外表の見出しにする前後の文字数。短い文脈から順に作り、使うときは長い文脈から引く
CONTEXTS = [(0, 1), (1, 0), (1, 1), (0, 2), (2, 0), (1, 2), (2, 1), (0, 3), (3, 0), (2, 2), (1, 3), (3, 1)]
# 誤りの重みと使う文字数。青空文庫は量が多いので、先頭だけを軽い重みで使う。
# CC BY-SA の素材は例外表に使わない: 現代文 (mod) は全部、単語 (wd) は wordfreq にしかない語 (data/wd_skip.npy が真の字) を外す
PARTS = [("az", 10**7, 0.35), ("wd", None, 1.0)]
# dev の正解率だけを見て選んだ値
MIN_GAIN, THETA = 1.6, 6.0


def mix(h):
    h = h ^ (h >> U(29))
    h = h * U(0xBF58476D1CE4E5B9)
    return h ^ (h >> U(32))


def keys(x, pos, t, word):
    before, after = CONTEXTS[t]
    h, ok = np.full(len(pos), t + 1, U), np.ones(len(pos), bool)
    for o in range(-before, after + 1):
        p = pos + o
        inside = (p >= 0) & (p < len(x))
        v = np.where(inside, x[np.clip(p, 0, len(x) - 1)], 0)
        ok &= inside & ~(word & (v <= 1))
        h = mix((h + v.astype(U) + U(1)) * M)
    return h, ok


def answers(net, x, amb, batch=32, width=256, ctx=20):
    """曖昧な字の位置ごとに、ネットの答えと、2位との差 (8倍して 0〜127 に丸めた値)"""
    n, step = len(x), width - 2 * ctx
    starts = np.arange(0, n, step)
    padded = np.concatenate([np.zeros(ctx, np.int64), x.astype(np.int64), np.zeros(width + ctx, np.int64)])
    positions, choice, margin = [], [], []
    with torch.no_grad(), torch.autocast("cpu", torch.bfloat16):
        for i in range(0, len(starts), batch):
            group = starts[i:i + batch]
            h = net.feats(torch.from_numpy(np.stack([padded[s:s + width] for s in group]))).float()
            row, col, at = [], [], []
            for r, s in enumerate(group):
                p = np.nonzero(amb[s:min(s + step, n)])[0]
                row.append(np.full(len(p), r)), col.append(p + ctx), at.append(p + s)
            row, col, at = map(np.concatenate, (row, col, at))
            if not len(at):
                continue
            top, index = net.logits(h[torch.from_numpy(row), torch.from_numpy(col)], torch.from_numpy(amb[at].astype(np.int64))).float().topk(2, 1)
            positions.append(at), choice.append(index[:, 0].numpy().astype(np.int8))
            margin.append(np.clip((top[:, 0] - top[:, 1]).numpy() * 8, 0, 127).astype(np.int8))
    return tuple(map(np.concatenate, (positions, choice, margin)))


def exceptions(parts):
    """[(文字, 位置, 答え, 差, 正解, 重み, 単語か)] -> (見出しのハッシュ, 正しい候補の番号)"""
    offsets = np.cumsum([0] + [len(p[0]) for p in parts])
    x = np.concatenate([p[0] for p in parts])
    pos = np.concatenate([p[1] + o for p, o in zip(parts, offsets)])
    cur, margin, y = (np.concatenate([p[k] for p in parts]) for k in (2, 3, 4))
    weight = np.concatenate([np.full(len(p[1]), p[5], np.float32) for p in parts])
    word = np.concatenate([np.full(len(p[1]), p[6]) for p in parts])
    low = (y >= 0) & (margin <= THETA * 8)
    pos, cur, y, weight, word = pos[low], cur[low].copy(), y[low], weight[low], word[low]
    hashes, values = [], []
    for t in range(len(CONTEXTS)):
        h, ok = keys(x, pos, t, word)
        wrong = np.unique(h[ok & (cur != y)])
        j = np.searchsorted(wrong, h)
        j[j == len(wrong)] = 0
        i = np.nonzero(ok & (wrong[j] == h))[0]
        j = j[i]
        kept = np.bincount(j, weight[i] * (cur[i] == y[i]), len(wrong))
        count = np.bincount(j.astype(np.int64) * 12 + y[i], weight[i], len(wrong) * 12).reshape(-1, 12)
        best, use = count.argmax(1).astype(np.int8), count.max(1) - kept >= MIN_GAIN
        hashes.append(wrong[use]), values.append(best[use])
        fix = use[j]
        cur[i[fix]] = best[j[fix]]
    h, first = np.unique(np.concatenate(hashes), return_index=True)
    return h, np.concatenate(values)[first]


def fuse(h, value, tag_bits=12, value_bits=4):
    """見出しを保存しない検索表 (4-wise binary fuse filter)。無関係な見出しに当たる確率は 1/2^tag_bits"""
    n = len(h)
    seg = 1 << max(3, int(math.floor(math.log(n) / math.log(2.91) - 0.5)))
    count = max(1, int(math.ceil(n * max(1.075, 0.77 + 0.305 * math.log(600000) / math.log(n)) / seg)) - 3)
    size = (count + 3) * seg
    for seed in range(1, 400):
        a = mix(h + U(seed) * M)
        start = (((a >> U(32)) * U(count * seg)) >> U(32)).astype(np.int64)
        g = mix(a ^ M)
        slots = np.stack([start] + [(start + k * seg) ^ ((g >> U(16 * (k - 1))) & U(seg - 1)).astype(np.int64) for k in (1, 2, 3)], 1)
        tag = mix(g + M) >> U(20)
        degree, owner = np.zeros(size, np.int64), np.zeros(size, np.int64)
        for k in range(4):
            np.add.at(degree, slots[:, k], 1)
            np.bitwise_xor.at(owner, slots[:, k], np.arange(n))
        queue, order = [int(i) for i in np.nonzero(degree == 1)[0]], []
        degree, owner, rows = degree.tolist(), owner.tolist(), slots.tolist()
        while queue:
            i = queue.pop()
            if degree[i] != 1:
                continue
            e = owner[i]
            order.append((e, i))
            for p in rows[e]:
                degree[p] -= 1
                owner[p] ^= e
                if degree[p] == 1:
                    queue.append(p)
        if len(order) == n:
            break
        if seed % 20 == 0:
            count += 1
            size = (count + 3) * seg
    else:
        raise RuntimeError("検索表を作れません")
    table, want = [0] * size, (((tag & U((1 << tag_bits) - 1)) << U(value_bits)) | value.astype(U)).tolist()
    for e, i in reversed(order):
        v = want[e]
        for p in rows[e]:
            if p != i:
                v ^= table[p]
        table[i] = v
    return [seed, seg, count, size, tag_bits], np.array(table, np.uint32)


def bits(v, b):
    v = np.asarray(v, np.uint32).reshape(-1)
    return np.packbits(((v[:, None] >> np.arange(b, dtype=np.uint32)) & 1).astype(np.uint8).reshape(-1), bitorder="little").tobytes()


def quantize(w, b, axis):
    scale = np.sqrt((w**2).mean(axis, keepdims=True)) * {2: 1.0, 4: 0.36}[b] + 1e-8
    return np.clip(np.floor(w / scale) + (1 << b) / 2, 0, (1 << b) - 1).astype(int), scale


def log_scale(s, b=4):
    v = np.log2(s)
    lo, hi = np.percentile(v, 0.5), np.percentile(v, 99.5)
    step = (hi - lo) / ((1 << b) - 1)
    return np.clip(np.round((v - lo) / step), 0, (1 << b) - 1).astype(int), float(lo), float(step)


def varint(numbers):
    out = bytearray()
    for x in map(int, numbers):
        while x >= 128:
            out.append(x & 127 | 128)
            x >>= 7
        out.append(x)
    return bytes(out)


def main():
    kana = [chr(c) for c in range(ord("ァ"), ord("ヺ") + 1)] + ["ー"]
    katakana = lambda c: chr(ord(c) + 0x60) if "ぁ" <= c <= "ゖ" else c
    is_kana = lambda c: "ァ" <= katakana(c) <= "ヺ" or c == "ー"

    tab = json.load(open(TAB, encoding="utf-8"))
    vocab, amb, top = tab["vocab"], tab["amb"], tab["top"]
    cands = {c: [r[0] if v == "？" else v for v in r] for c, r in tab["cands"].items()}
    data = train.load_data(DATA)
    z = torch.load(SRC, map_location="cpu", weights_only=True)
    c, state = z["cfg"], {**z["sd"], **z["ema"]}

    net = train.Net(len(data["amb_of"]), int(data["CP"].max()) + 1, c, dict(CP=data["CP"].astype(np.int64), CM=data["CM"], PR=data["PR"]))
    net.load_state_dict(state, strict=False)
    net.bits = dict(emb=c["ebits"], w=c["wbits"], pe=c["pbits"], dw=4)
    net.eval()
    w = {k: v.float().numpy() for k, v in state.items()}

    chars = sorted((set(vocab) - {"、"}) | {ch for ch, r in top.items() if not (is_kana(ch) and r == katakana(ch)) and ch != "、"})
    known = [ch for ch in chars if ch in vocab]
    order = np.array([0, 1, 2, 3] + [vocab[ch] for ch in known])
    renumber = np.zeros(max(vocab.values()) + 1, np.int16)
    renumber[order] = np.arange(len(order))

    parts, skip = [], np.load("data/wd_skip.npy")
    for name, limit, weight in PARTS:
        x, y, t0 = data[name + "_x"][:limit], data[name + "_y"][:limit], time.time()
        at, choice, margin = answers(net, x, data["amb_of"][x])
        s = y[at] >= 0
        if name == "wd":
            s &= ~skip[at]
        parts.append((renumber[x], at[s], choice[s], margin[s], y[at][s], weight, name == "wd"))
        print(name, len(x), "字", round(time.time() - t0), "秒", flush=True)
    h, value = exceptions(parts)
    print("例外", len(h))

    out, head = {}, {}
    readings = [cands[ch] if ch in cands else [top.get(ch, katakana(ch) if is_kana(ch) else "")] for ch in chars]
    ranked = [r for r, _ in sorted(collections.Counter(r for rs in readings for r in rs).items(), key=lambda t: (-t[1], t[0]))]
    number = {r: i for i, r in enumerate(ranked)}
    index = np.array([number[r] for rs in readings for r in rs])
    out["cp"] = varint(np.diff([ord(ch) for ch in chars], prepend=0))
    out["nc"] = bytes(len(r) | (16 if ch in vocab else 0) for ch, r in zip(chars, readings))
    out["rs"] = b"".join(bytes(kana.index(k) + 1 for k in r) + b"\0" for r in ranked)
    out["ri"], out["rh"] = (index & 255).astype(np.uint8).tobytes(), (index >> 8).astype(np.uint8).tobytes()
    rows = [(amb[ch], k) for ch in chars if ch in cands for k in range(1, len(cands[ch]))]
    pe = [data["CP"][a, k] for a, k in rows]
    bias = np.array([w["bias"][p] + data["PR"][a, k] - data["PR"][a, 0] for p, (a, k) in zip(pe, rows)])
    out["bias"] = bits(np.clip(np.round((bias + 10) * 4), 0, 63).astype(int), 6)
    for k, v in (("emb", w["emb"][order]), ("pe", w["pe"][pe])):
        q, scale = quantize(v, 2, 1)
        s, lo, step = log_scale(scale[:, 0])
        out[k], out[k + "s"], head[k] = bits(q, 2), bits(s, 4), [list(v.shape), lo, step]
    for names, b, axis in ((("up", "out", "w1.0", "w2.0", "w1.1", "w2.1", "acc"), 2, 0), (("dw.0", "dw.1"), 4, 2)):
        for k in names:
            q, scale = quantize(w[k], b, axis)
            out[k], out[k + "s"], head[k] = bits(q, b), scale.reshape(-1).astype(np.float16).tobytes(), [list(w[k].shape)]
    for k in "gb":
        out[k], head[k] = w[k].astype(np.float16).tobytes(), [list(w[k].shape)]
    head["ab"] = [round(float(v), 4) for v in w["accb"]]
    head["mem"], table = fuse(h, value)
    out["mem"] = bits(table, 16)
    head["th"], head["loops"] = THETA, c["loops"]

    sections = [("hdr", json.dumps(head, separators=(",", ":")).encode()), *out.items()]
    raw = b"".join(struct.pack("<B", len(k)) + k.encode() + struct.pack("<I", len(v)) + v for k, v in sections)
    with open(DST, "wb") as f:
        f.write(raw)
    print(DST, len(raw), "bytes")


if __name__ == "__main__":
    main()
