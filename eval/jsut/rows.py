"""JSUT basic5000 から試験の1,000文を選ぶ -> rows.json"""
import json, sys, types
P = types.ModuleType('chibi_yomi'); P.__path__ = ['chibi-yomi/src/chibi_yomi']; sys.modules['chibi_yomi'] = P   # 本体を読むと PyTorch が要るので、使う部品だけを読む
from chibi_yomi.prepare import evalsets
rows, _ = evalsets.jsut('jsut-label')
json.dump(rows, open('rows.json', 'w'))
print(len(rows), '文')
