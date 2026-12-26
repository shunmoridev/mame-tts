#!/usr/bin/env node
// SPDX-License-Identifier: Apache-2.0
import fs from 'node:fs';
import { parseArgs } from 'node:util';
import { load, wav } from './src/index.js';
const USAGE = '使い方: mame-tts "文章" [-o out.wav] [--voice yamato|mio|heart|michael] [--speed 1.0] [--kana] [--help]';

try {
  const { values: v, positionals } = parseArgs({ allowPositionals: true, options: { output: { type: 'string', short: 'o', default: 'out.wav' }, voice: { type: 'string', default: 'yamato' }, speed: { type: 'string', default: '1' }, kana: { type: 'boolean' }, help: { type: 'boolean', short: 'h' } } });
  const text = positionals.join(' ');
  if (v.help) console.log(USAGE);
  else if (!text) throw new Error(USAGE);
  else if (v.kana) console.log((await load()).kana(text));
  else {
    const speaker = await load();
    const { audio, sampleRate } = speaker.speak(text, { voice: v.voice, speed: Number(v.speed) });
    fs.writeFileSync(v.output, wav(audio, sampleRate));
    console.log(`${v.output} (${(audio.length / sampleRate).toFixed(1)}秒)`);
  }
} catch (e) { console.error(e.message); process.exitCode = 1; }
