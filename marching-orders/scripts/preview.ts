// Print the pictures in colour in a terminal: tsx scripts/preview.ts
import { CRUMBS } from '../src/core/palette';
import { PICTURES } from './lib/art';
const rgb = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)).join(';');
for (const p of PICTURES) {
  const counts: Record<string, number> = {};
  console.log(`${p.id} ${p.art[0].length}x${p.art.length}`);
  for (const row of p.art) {
    if (row.length !== p.art[0].length) console.log('  !! ragged row');
    let s = '';
    for (const ch of row) {
      const c = CRUMBS.find((k) => k.key === ch);
      if (c) counts[ch] = (counts[ch] ?? 0) + 1;
      s += c ? `\x1b[48;2;${rgb(c.base)}m  \x1b[0m` : '  ';
    }
    console.log(s);
  }
  console.log(counts);
}
