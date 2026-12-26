"""学習した .pt を配布用の chibi-tts-looped-cnn.bin に詰める。  python pack.py out/e144.pt ../../models/chibi-tts-looped-cnn.bin"""
import json
import os
import struct
import sys

import numpy as np
import torch

from chibi_tts.text import SYMBOLS
from student import Student, q


def bits(v, k):
    v = v.astype(np.uint8).ravel()
    return np.packbits(((v[:, None] >> np.arange(k)) & 1).astype(np.uint8).ravel(), bitorder="little").tobytes()


def pack(src, dst):
    z = torch.load(src, map_location="cpu", weights_only=True)
    c = z["cfg"]
    model = Student(c, len(SYMBOLS), len(z["sd"]["v1"]))
    model.load_state_dict(z["sd"])
    layout = {"w1": (0, c["wbits"]), "w2": (0, c["wbits"]), "dw": (2, 4), "tok": (1, 4), "pit": (1, 4), "dur": (0, 4), "out": (0, 4)}
    header = {"cfg": {k: c[k] for k in ("d", "ex", "eb", "el", "db", "dl", "wbits")}, "name": os.path.splitext(os.path.basename(src))[0], "t": []}
    body = b""
    for name, p in model.state_dict().items():
        p = p.float()
        ax, b = layout.get(name.split(".")[-2] if "." in name else name, (None, 16))
        if ax is None:
            body += p.numpy().astype(np.float16).tobytes()
        else:
            scale = p.pow(2).mean(ax, keepdim=True).sqrt() * {2: 1.0, 4: 0.36}[b] + 1e-8
            half = 2 ** (b - 1)
            i = (torch.floor(p / scale) + half).clamp(0, 2 * half - 1)
            s16 = scale.numpy().astype(np.float16)
            restored = (i - half + 0.5) * torch.from_numpy(s16.astype(np.float32))
            assert (restored - q(p, b, ax)).abs().max() < 2e-3 * p.abs().max(), name
            body += s16.tobytes() + bits(i.numpy(), b)
        header["t"].append([name, list(p.shape), b, ax or 0])
    h = json.dumps(header, separators=(",", ":")).encode()
    out = struct.pack("<I", len(h)) + h + body
    with open(dst, "wb") as f:
        f.write(out)
    print(dst, len(out), "bytes")


if __name__ == "__main__":
    pack(*sys.argv[1:3])
