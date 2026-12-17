// Joins the chapter videos into one file and merges their subtitles with the right offsets.
// Usage: node tutorial/concat.mjs   (after the chapters are recorded into tutorial/videos/)
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const dir = 'tutorial/videos';
const out = 'BESSMA-tutorial-full';
const parts = readdirSync(dir).filter((f) => /^\d\d-.*\.mp4$/.test(f)).sort();
if (!parts.length) throw new Error(`no chapter videos in ${dir}`);

const list = join(dir, 'concat.txt');
writeFileSync(list, parts.map((p) => `file '${p}'`).join('\n'));
execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', list, '-c', 'copy', '-movflags', '+faststart', join(dir, `${out}.mp4`)], { stdio: 'inherit' });

const toSec = (t) => {
  const [h, m, rest] = t.split(':');
  return Number(h) * 3600 + Number(m) * 60 + Number(rest.replace(',', '.'));
};
const toTs = (s) => {
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${sec.toFixed(3).padStart(6, '0').replace('.', ',')}`;
};
let offset = 0;
let n = 0;
const cues = [];
const chapters = [];
for (const p of parts) {
  const srt = join(dir, p.replace(/\.mp4$/, '.srt'));
  chapters.push(`${toTs(offset).slice(0, 8)}  ${p.replace(/\.mp4$/, '')}`);
  if (existsSync(srt)) {
    for (const block of readFileSync(srt, 'utf8').trim().split(/\n\n+/)) {
      const [, time, ...text] = block.split('\n');
      const [a, b] = time.split(' --> ').map(toSec);
      cues.push(`${++n}\n${toTs(a + offset)} --> ${toTs(b + offset)}\n${text.join('\n')}\n`);
    }
  }
  offset += Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', join(dir, p)]).toString().trim());
}
writeFileSync(join(dir, `${out}.srt`), cues.join('\n'));
writeFileSync(join(dir, 'chapters.txt'), `${chapters.join('\n')}\n${toTs(offset).slice(0, 8)}  end\n`);
console.log(`${out}.mp4 · ${parts.length} chapters · ${Math.round(offset / 60)} min`);
