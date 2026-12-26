// タブの切り替え。#read、#type、#tune で直接開ける
import { ctx, sound } from './common.js';
import * as type from './type.js';
import * as read from './read.js';
import * as tune from './tune.js';
const TABS = { read, type, tune }, NAMES = Object.keys(TABS), $ = i => document.getElementById(i);
let now;
const show = name => {
  if (name === now) return; if (now) TABS[now].leave(); now = name;
  for (const n of NAMES) { const b = $('tab-' + n), on = n === name; b.ariaSelected = String(on); b.tabIndex = on ? 0 : -1; $('p-' + n).hidden = !on; }
  TABS[name].enter();
};
const go = name => { if (location.hash !== '#' + name) history.replaceState(null, '', '#' + name); show(name); };
const route = () => { const h = location.hash.slice(1); const known = Object.hasOwn(TABS, h); if (known || !now) show(known ? h : 'read'); };
for (const n of NAMES) {
  $('tab-' + n).onclick = () => go(n);
  $('tab-' + n).onkeydown = e => { const d = { ArrowRight: 1, ArrowLeft: -1 }[e.key]; if (!d) return; e.preventDefault(); const m = NAMES[(NAMES.indexOf(n) + d + NAMES.length) % NAMES.length]; go(m); $('tab-' + m).focus(); };
}
addEventListener('hashchange', route);
// 最初の操作で音の出口を開けておくと、1音目が遅れない
for (const k of ['keydown', 'pointerup']) addEventListener(k, () => { if (ctx?.state !== 'running') sound(); }, true);
/** 文を調声へ渡して、そのタブへ移る */
const toTune = (text, o) => { sound(); go('tune'); scrollTo(0, 0); tune.open(text, o); };
type.start(toTune); read.start(toTune); route();
$('size').innerHTML = [['読み（mame-yomi）', 253], ['声（chibi-tts-looped-cnn）', 202], ['英語の発音', 107], ['プログラム', 71]].map(([n, k]) => `<div><span>${n}</span><i style="width:${k / 253 * 100}%"></i><b>${k}KB</b></div>`).join('');
