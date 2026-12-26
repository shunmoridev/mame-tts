// 試験の文を mame-tts で読む -> out.json
import fs from 'node:fs';
import { load } from '../../src/index.js';
const speaker = await load(), rows = JSON.parse(fs.readFileSync('rows.json'));
fs.writeFileSync('out.json', JSON.stringify(rows.map(r => speaker.kana(r.text))));
