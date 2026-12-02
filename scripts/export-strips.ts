/**
 * Turns folders of labelled cells, as `pnpm export:handwriting` writes them, into the strips a
 * model reads that takes the whole grade at once (see `strip`), for uteg-handwriting to train on.
 * Also says how many of the cells the digit model reads right, to compare with.
 *
 *   pnpm export:strips <out folder> <cell folder>...
 *
 * Each cell folder becomes a folder of the same name in the out folder.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { loadModel, type StoredModel } from '../app/lib/scan/digits';
import stored from '../app/lib/scan/digitModel.json';
import { readGrade, strip } from '../app/lib/scan/grade';

const HEIGHT = 32;

const [out, ...folders] = process.argv.slice(2);
if (!out || folders.length === 0) {
  throw new Error('Usage: pnpm export:strips <out folder> <cell folder>...');
}
const model = loadModel(stored as StoredModel);

for (const folder of folders) {
  const target = join(out, basename(folder));
  mkdirSync(target, { recursive: true });
  const labels: string[] = [];
  let right = 0;
  let cells = 0;
  for (const line of readFileSync(join(folder, 'labels.csv'), 'utf8').trim().split('\n')) {
    const [name, grade] = line.trim().split(',');
    const pgm = readFileSync(join(folder, `${name}.pgm`));
    const [header, width, height] = pgm
      .toString('latin1', 0, 32)
      .match(/^P5\s+(\d+)\s+(\d+)\s+255\s/)!;
    const cell = {
      width: Number(width),
      height: Number(height),
      data: new Uint8Array(pgm.subarray(header.length)),
    };
    cells++;
    const decimals = grade.split('.')[1]?.length ?? 0;
    const read = readGrade(model, cell, Math.max(2, decimals));
    if (read?.value === Math.round(Number(grade) * 1000)) right++;

    const strokes = strip(cell, HEIGHT);
    if (!strokes) continue;
    const pixels = Uint8Array.from(strokes.data, (ink) => Math.round(ink * 255));
    const stripHeader = Buffer.from(`P5 ${strokes.width} ${HEIGHT} 255\n`);
    writeFileSync(join(target, `${name}.pgm`), Buffer.concat([stripHeader, pixels]));
    labels.push(`${name},${grade}\n`);
  }
  writeFileSync(join(target, 'labels.csv'), labels.join(''));
  process.stdout.write(`${basename(folder)}: ${right}/${cells} read right by the digit model\n`);
}
