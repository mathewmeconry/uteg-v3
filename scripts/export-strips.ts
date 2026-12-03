/**
 * Turns folders of labelled cells, as `pnpm export:handwriting` writes them, into the strips a
 * model reads that takes the whole grade at once (see `strip`), for uteg-handwriting to train on.
 * Also says how many of the cells the digit model reads right, to compare with.
 *
 *   pnpm export:strips <out folder> <cell folder>...
 *
 * Each cell folder becomes a folder of the same name in the out folder, with the cells' single
 * digits in its `digits` folder.
 */
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { loadModel, type StoredModel } from '../app/lib/scan/digits';
import stored from '../app/lib/scan/digitModel.json';
import { readGrade, segment, strip } from '../app/lib/scan/grade';
import type { Gray } from '../app/lib/scan/sheet';

const HEIGHT = 32;

const [out, ...folders] = process.argv.slice(2);
if (!out || folders.length === 0) {
  throw new Error('Usage: pnpm export:strips <out folder> <cell folder>...');
}
const model = loadModel(stored as StoredModel);

for (const folder of folders) {
  const target = join(out, basename(folder));
  mkdirSync(target, { recursive: true });
  rmSync(join(target, 'digits'), { recursive: true, force: true });
  const labels: string[] = [];
  let right = 0;
  let cells = 0;
  let digitCount = 0;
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
    writePgm(join(target, `${name}.pgm`), strokes.width, HEIGHT, pixels);
    labels.push(`${name},${grade}\n`);
    digitCount += writeDigits(join(target, 'digits'), name, cell, grade);
  }
  writeFileSync(join(target, 'labels.csv'), labels.join(''));
  process.stdout.write(
    `${basename(folder)}: ${right}/${cells} read right by the digit model, ${digitCount} digits\n`,
  );
}

function writePgm(path: string, width: number, height: number, pixels: Uint8Array) {
  writeFileSync(path, Buffer.concat([Buffer.from(`P5 ${width} ${height} 255\n`), pixels]));
}

/**
 * The cell's digits, each cut to its ink, as `<name>-<index>-<digit>.pgm`, so new grades can be
 * drawn in the writer's own hand. Only cells cut into as many pieces as the grade has digits, or
 * one more where a comma is, like the digit model's training.
 */
function writeDigits(target: string, name: string, cell: Gray, grade: string) {
  const digitLabels = grade.replace(/\D/g, '').split('').map(Number);
  const whole = grade.split('.')[0].length;
  const { width, digits, point } = segment(cell);
  const labels =
    digits.length === digitLabels.length + 1 && point === null && whole < digitLabels.length
      ? digitLabels.toSpliced(whole, 0, -1)
      : digitLabels;
  if (digits.length !== labels.length) return 0;

  const pieces = digits.map((digit) => {
    // Leftovers of the table's lines above a digit and the printed text below it can join it:
    // only what sits at the height of its main stroke stays, and a little above, like the bar
    // of a 5.
    const main = digit.toSorted((a, b) => b.pixels.length - a.pixels.length)[0];
    const mainHeight = main.maxY - main.minY + 1;
    const group = digit.filter(
      (blob) =>
        (blob.minY + blob.maxY) / 2 >= main.minY - 0.3 * mainHeight &&
        (blob.minY + blob.maxY) / 2 <= main.maxY,
    );
    const minX = Math.min(...group.map((blob) => blob.minX));
    const minY = Math.min(...group.map((blob) => blob.minY));
    const boxWidth = Math.max(...group.map((blob) => blob.maxX)) - minX + 1;
    const boxHeight = Math.max(...group.map((blob) => blob.maxY)) - minY + 1;
    return { group, mainHeight, minX, minY, boxWidth, boxHeight };
  });
  // A count that matches by chance: a speck or printed text taken for a digit. Decimals written
  // smaller are still more than a third of the whole digits' height.
  const tallest = Math.max(...pieces.map(({ mainHeight }) => mainHeight));
  const odd = pieces.some(
    ({ mainHeight, boxWidth, boxHeight }, index) =>
      labels[index] >= 0 && (mainHeight < 0.35 * tallest || boxWidth > 1.5 * boxHeight),
  );
  if (odd) return 0;

  mkdirSync(target, { recursive: true });
  let written = 0;
  pieces.forEach(({ group, minX, minY, boxWidth, boxHeight }, index) => {
    // The comma is drawn by the training itself.
    if (labels[index] < 0) return;
    const pixels = new Uint8Array(boxWidth * boxHeight);
    for (const blob of group) {
      for (const pixel of blob.pixels) {
        const x = pixel % width;
        const y = (pixel - x) / width;
        pixels[(y - minY) * boxWidth + x - minX] = 255;
      }
    }
    writePgm(join(target, `${name}-${index}-${labels[index]}.pgm`), boxWidth, boxHeight, pixels);
    written++;
  });
  return written;
}
