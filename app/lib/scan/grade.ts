import { classify, GLYPH_SIZE, SEPARATOR, STRUCK, type DigitModel, type Shape } from './digits';
import { BELOW_LINE, CROP_SCALE, inkMask, type Gray } from './sheet';

/** In thousandths, with the next likely values. Confidence is the probability of the reading. */
export type ReadGrade = { value: number; confidence: number; alternatives: number[] };

type Blob = { minX: number; maxX: number; minY: number; maxY: number; pixels: number[] };

/** Digits fill this many pixels of a glyph's longer side, as in MNIST. */
const GLYPH_BOX = 20;
/** How much a missing decimal point counts against a reading, as in "935" for 9.35. */
const MISSING_POINT = Math.log(0.2);
const ALL_DIGITS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9];

/** How much taking two neighbouring pieces as one digit counts against a reading. */
const MERGED = 0.5;
/** What a reading behind crossed out pieces counts at most: well below SURE. */
const CORRECTED = 0.5;
/** Pixels from the edge of a cell where table lines are: 1.5pt at the 4 pixels per point of findPage. */
const EDGE = 6;
/** Pixels a line may wander off straight over the width of a cell. */
const LINE_BAND = 2;

/** The grade written in a cell, or null when nothing readable is in it. */
export function readGrade(model: DigitModel, cell: Gray, precision: number): ReadGrade | null {
  const { ink, width, digits, point } = segment(cell);
  const pointX = point && centreX([point]);
  const shapeOf = shapes(digits);
  const classified = new Map<Blob[], Float32Array>();
  const probabilities = (group: Blob[]) => {
    if (!classified.has(group)) {
      classified.set(group, classify(model, toGlyph(ink, width, group), shapeOf(group)));
    }
    return classified.get(group)!;
  };
  const read = (groups: Blob[][]) =>
    decodeGrade(
      groups.map(probabilities),
      pointX === null ? null : groups.filter((group) => centreX(group) < pointX).length,
      precision,
    );
  // Strokes of one digit can lie apart, like the bar of a 5. If they read better as one, they are,
  // but never across the point.
  const merged = digits.slice(1).map((_, index) => {
    const [left, right] = [digits[index], digits[index + 1]];
    if (pointX !== null && centreX(left) < pointX && pointX < centreX(right)) return null;
    const reading = read(digits.toSpliced(index, 2, [...left, ...right]));
    return reading && { ...reading, confidence: reading.confidence * MERGED };
  });
  const readings = [read(digits), ...merged].filter((reading) => reading !== null);
  if (readings.length === 0) return null;
  return readings.reduce((best, reading) =>
    reading.confidence > best.confidence ? reading : best,
  );
}

/**
 * For each group of the pieces, how tall it is and how far down it starts, both relative to the
 * pieces' tallest. A decimal comma is short and low, which its stretched glyph no longer shows.
 */
export function shapes(pieces: Blob[][]) {
  const top = Math.min(...pieces.flat().map(({ minY }) => minY));
  const tallest = Math.max(...pieces.map((group) => heightOf(group)));
  return (group: Blob[]): Shape => [
    heightOf(group) / tallest,
    (Math.min(...group.map(({ minY }) => minY)) - top) / tallest,
  ];
}

function heightOf(group: Blob[]) {
  return (
    Math.max(...group.map(({ maxY }) => maxY)) - Math.min(...group.map(({ minY }) => minY)) + 1
  );
}

/**
 * The digits of a cell from left to right, each as the blobs it is made of, and the decimal point
 * if there is one: a small blob in the lower half of the digits. A comma is one of the digits, the
 * decoder tells it apart. They are in the cell's ink with the slant undone, which is `width` wide.
 */
export function segment(cell: Gray): {
  ink: Uint8Array;
  width: number;
  digits: Blob[][];
  point: Blob | null;
} {
  const strokes = strokesOf(cell);
  if (strokes.length === 0) {
    return {
      ink: new Uint8Array(cell.width * cell.height),
      width: cell.width,
      digits: [],
      point: null,
    };
  }
  const { ink, width } = upright(strokes, cell.width);
  const found = findBlobs(ink, width);

  const tallest = Math.max(...found.map(({ minY, maxY }) => maxY - minY + 1));
  const tall = found.filter(({ minY, maxY }) => maxY - minY + 1 >= 0.6 * tallest);
  const top = Math.min(...tall.map(({ minY }) => minY));
  const bottom = Math.max(...tall.map(({ maxY }) => maxY));
  const isPoint = ({ minX, maxX, minY, maxY }: Blob) =>
    maxY - minY + 1 < 0.4 * tallest &&
    maxX - minX + 1 < 0.6 * tallest &&
    (minY + maxY) / 2 > top + 0.55 * (bottom - top);
  const isMark = (blob: Blob) => !isPoint(blob) && blob.maxY - blob.minY + 1 < 0.3 * tallest;

  // Strokes of one digit overlap horizontally, like the two of a 4.
  const groups: Blob[][] = [];
  for (const blob of found
    .filter((blob) => !isPoint(blob) && !isMark(blob))
    .toSorted((a, b) => a.minX - b.minX)) {
    const last = groups.at(-1);
    const right = last ? Math.max(...last.map(({ maxX }) => maxX)) : -Infinity;
    const left = last ? Math.min(...last.map(({ minX }) => minX)) : Infinity;
    const overlap = Math.min(right, blob.maxX) - Math.max(left, blob.minX) + 1;
    const narrower = Math.min(right - left + 1, blob.maxX - blob.minX + 1);
    if (last && overlap >= 0.5 * narrower) last.push(blob);
    else groups.push([blob]);
  }
  // Short strokes high up, like the bar of a 5, belong to the digit next to them. Others are specks.
  for (const mark of found.filter(isMark)) {
    const distance = (group: Blob[]) => Math.abs(centreX(group) - centreX([mark]));
    const nearest = groups.toSorted((a, b) => distance(a) - distance(b))[0];
    if (nearest && distance(nearest) < 0.5 * tallest) nearest.push(mark);
  }
  const digits = groups.flatMap((group) => splitTouching(group, ink, width, bottom - top + 1));
  // Between digits, the largest: a speck before or after them is no point.
  const first = digits.at(0);
  const last = digits.at(-1);
  const points = found.filter(
    (blob) =>
      isPoint(blob) &&
      first !== undefined &&
      last !== undefined &&
      centreX([blob]) > centreX(first) &&
      centreX([blob]) < centreX(last),
  );
  return {
    ink,
    width,
    digits,
    point: points.toSorted((a, b) => b.pixels.length - a.pixels.length)[0] ?? null,
  };
}

/**
 * What is written in a cell: its ink without the table's lines, without what belongs to the next
 * row, and without specks.
 */
function strokesOf(cell: Gray) {
  // Relative to the paper nearby, so a shadow over part of the cell is no ink.
  const mask = inkMask(cell, Math.round(cell.height / 2));
  removeLines(mask, cell.width, cell.height);
  // Below the line under the cell, what starts there belongs to the next row.
  const line = cell.height - BELOW_LINE * CROP_SCALE;
  // What is left of a line is long and thin, near the edge.
  return findBlobs(mask, cell.width).filter((blob) => {
    const width = blob.maxX - blob.minX + 1;
    const height = blob.maxY - blob.minY + 1;
    if (blob.minY > line) return false;
    const nearEdge =
      blob.minX <= 2 * EDGE ||
      blob.minY <= 2 * EDGE ||
      blob.maxX >= cell.width - 1 - 2 * EDGE ||
      blob.maxY >= cell.height - 1 - 2 * EDGE;
    return blob.pixels.length >= 3 && !(nearEdge && (width > 6 * height || height > 6 * width));
  });
}

/** Slants tried each way, as a shift of one pixel per this many rows at most: up to 45°. */
const SLANT_STEPS = 16;

/**
 * The strokes' ink with their slant undone, and its width. The slant is the one that, undone,
 * leaves the sharpest columns of ink. Digits that lean into each other's columns come apart, and
 * look like the upright ones of MNIST.
 */
function upright(strokes: Blob[], width: number) {
  const height = Math.max(...strokes.map((blob) => blob.maxY)) + 1;
  const pixels = strokes.flatMap((blob) => blob.pixels);
  // Rows keep their place at the bottom and move the more the higher they are.
  const shiftOf = (slant: number, y: number) => Math.round(slant * (height - 1 - y));
  const sharpness = (slant: number) => {
    const columns = new Map<number, number>();
    for (const index of pixels) {
      const x = index % width;
      const column = x - shiftOf(slant, (index - x) / width);
      columns.set(column, (columns.get(column) ?? 0) + 1);
    }
    let sum = 0;
    for (const count of columns.values()) sum += count * count;
    return sum;
  };
  // Upright first, so writing without a clear slant stays as it is.
  let slant = 0;
  let best = sharpness(0);
  for (let step = 1; step <= SLANT_STEPS; step++) {
    for (const candidate of [step / SLANT_STEPS, -step / SLANT_STEPS]) {
      const score = sharpness(candidate);
      if (score > best) [slant, best] = [candidate, score];
    }
  }

  const left = Math.max(0, shiftOf(slant, 0));
  const right = Math.max(0, -shiftOf(slant, 0));
  const uprightWidth = width + left + right;
  const ink = new Uint8Array(uprightWidth * height);
  for (const index of pixels) {
    const x = index % width;
    const y = (index - x) / width;
    ink[y * uprightWidth + x - shiftOf(slant, y) + left] = 1;
  }
  return { ink, width: uprightWidth };
}

/**
 * Digits written into each other are one blob, wider than a digit. It is cut where the least ink
 * is, near where equally wide digits would end.
 */
function splitTouching(group: Blob[], ink: ArrayLike<number>, width: number, height: number) {
  const minX = Math.min(...group.map((blob) => blob.minX));
  const maxX = Math.max(...group.map((blob) => blob.maxX));
  const groupWidth = maxX - minX + 1;
  const pieces = Math.min(3, Math.round(groupWidth / (0.65 * height)));
  if (groupWidth <= height || pieces < 2) return [group];

  const columns = new Float32Array(groupWidth);
  const pixels = group.flatMap((blob) => blob.pixels);
  for (const index of pixels) columns[(index % width) - minX] += ink[index];
  const cuts = Array.from({ length: pieces - 1 }, (_, cut) => {
    const ideal = Math.round(((cut + 1) * groupWidth) / pieces);
    const reach = Math.round(groupWidth / pieces / 4);
    let best = ideal;
    for (let x = ideal - reach; x <= ideal + reach; x++) if (columns[x] < columns[best]) best = x;
    return minX + best;
  });
  const parts = Array.from({ length: pieces }, () => [] as number[]);
  for (const index of pixels) {
    parts[cuts.filter((cut) => index % width >= cut).length].push(index);
  }
  return parts.filter((part) => part.length > 0).map((part) => [blobOf(part, width)]);
}

/** Its bounds with loops: spread into Math.min, many pixels exceed Safari's limit of arguments. */
function blobOf(pixels: number[], width: number): Blob {
  const blob: Blob = { minX: Infinity, maxX: -Infinity, minY: Infinity, maxY: -Infinity, pixels };
  for (const index of pixels) {
    const x = index % width;
    const y = (index - x) / width;
    blob.minX = Math.min(blob.minX, x);
    blob.maxX = Math.max(blob.maxX, x);
    blob.minY = Math.min(blob.minY, y);
    blob.maxY = Math.max(blob.maxY, y);
  }
  return blob;
}

/**
 * The most likely grade for the digits' probabilities: up to 10, with at most `precision`
 * decimals. A missing point is allowed, it only makes a reading less likely. Judges correct a
 * grade by crossing it out or scribbling over it, and writing the new one after it: the pieces
 * before the grade may be crossed out, with the comma of the old grade among them.
 */
export function decodeGrade(
  probabilities: Float32Array[],
  pointAfter: number | null,
  precision: number,
): ReadGrade | null {
  const struck = probabilities.map((piece) =>
    Math.log(Math.max(piece[STRUCK] + piece[SEPARATOR], 1e-6)),
  );
  const readings = probabilities.flatMap((_, first) => {
    // The point is the new grade's: what comes after it is never crossed out.
    if (pointAfter !== null && pointAfter <= first) return [];
    const crossed = struck.slice(0, first).reduce((sum, log) => sum + log, 0);
    const after = pointAfter === null ? null : pointAfter - first;
    return readingsOf(probabilities.slice(first), after, precision).map((reading) => ({
      ...reading,
      score: reading.score + crossed,
      corrected: first > 0,
    }));
  });
  if (readings.length === 0) return null;
  const values = [
    ...new Set(
      readings
        // A "10.0" without its point scores as "1.00", which is far less likely as a grade.
        .toSorted((a, b) => b.score - a.score || b.whole - a.whole)
        .map(({ digits, whole }) => {
          const decimals = digits.slice(whole).join('').padEnd(3, '0');
          return Number(digits.slice(0, whole).join('')) * 1000 + Number(decimals);
        }),
    ),
  ];
  const best = readings.reduce((top, reading) => (reading.score > top.score ? reading : top));
  // A correction is for a person to check: never sure, however clearly it reads.
  const confidence = Math.exp(best.score) * (best.corrected ? CORRECTED : 1);
  return { value: values[0], confidence, alternatives: values.slice(1, 3) };
}

/** The readings of the pieces with their scores, the best of each layout and the next ones. */
function readingsOf(probabilities: Float32Array[], pointAfter: number | null, precision: number) {
  const all = probabilities.map((digit) => Array.from(digit, (p) => Math.log(Math.max(p, 1e-6))));
  // Without a point, the piece after the first digit, or after a 10, may be a decimal comma.
  const layouts =
    pointAfter !== null
      ? [{ logs: all, whole: pointAfter, separator: 0 }]
      : [
          ...[1, 2].map((whole) => ({ logs: all, whole, separator: null })),
          ...[1, 2]
            .filter((whole) => whole < all.length - 1)
            .map((whole) => ({
              logs: all.toSpliced(whole, 1),
              whole,
              separator: all[whole][SEPARATOR],
            })),
        ];
  const readings: { digits: number[]; whole: number; score: number }[] = [];
  for (const { logs, whole, separator } of layouts) {
    const decimals = logs.length - whole;
    if (whole < 1 || whole > 2 || decimals < 0 || decimals > precision) continue;
    // 10 is the only grade with two digits before the point, and nothing after it.
    const allowed = (index: number) => (whole === 2 ? [index === 0 ? 1 : 0] : ALL_DIGITS);
    const penalty = separator ?? (decimals > 0 ? MISSING_POINT : 0);
    const ranked = logs.map((log, index) => allowed(index).toSorted((a, b) => log[b] - log[a]));
    const best = ranked.map((digits) => digits[0]);
    const score = best.reduce((sum, digit, index) => sum + logs[index][digit], penalty);
    readings.push({ digits: best, whole, score });
    // The next likely readings differ in one digit.
    for (const [index, digits] of ranked.entries()) {
      if (digits.length < 2) continue;
      const next = digits[1];
      readings.push({
        digits: best.with(index, next),
        whole,
        score: score - logs[index][best[index]] + logs[index][next],
      });
    }
  }
  return readings;
}

/**
 * Clears the table's lines: rows or columns that are mostly ink. People write on the line, so
 * where a stroke crosses it, ink on both sides, the line stays to keep the digit whole.
 */
function removeLines(ink: Uint8Array, width: number, height: number) {
  const at = (x: number, y: number) => ink[y * width + x];
  // Ink within a few pixels counts, as a line on a photo is never exactly straight.
  const near = (x: number, y: number, horizontal: boolean) => {
    for (let offset = -LINE_BAND; offset <= LINE_BAND; offset++) {
      const [nx, ny] = horizontal ? [x, y + offset] : [x + offset, y];
      if (nx >= 0 && ny >= 0 && nx < width && ny < height && at(nx, ny)) return true;
    }
    return false;
  };
  const rows = Array.from({ length: height }, (_, y) => {
    let count = 0;
    for (let x = 0; x < width; x++) if (near(x, y, true)) count++;
    return count > 0.6 * width;
  });
  const columns = Array.from({ length: width }, (_, x) => {
    let count = 0;
    for (let y = 0; y < height; y++) if (near(x, y, false)) count++;
    return count > 0.6 * height;
  });
  const cleared = new Uint8Array(ink.length);
  for (let y = 0; y < height; y++) {
    if (!rows[y]) continue;
    let above = y;
    while (above > 0 && rows[above - 1]) above--;
    let below = y;
    while (below < height - 1 && rows[below + 1]) below++;
    for (let x = 0; x < width; x++) {
      const crossed = above > 0 && below < height - 1 && at(x, above - 1) && at(x, below + 1);
      if (!crossed) cleared[y * width + x] = 1;
    }
  }
  for (let x = 0; x < width; x++) {
    if (!columns[x]) continue;
    let left = x;
    while (left > 0 && columns[left - 1]) left--;
    let right = x;
    while (right < width - 1 && columns[right + 1]) right++;
    for (let y = 0; y < height; y++) {
      const crossed = left > 0 && right < width - 1 && at(left - 1, y) && at(right + 1, y);
      if (!crossed) cleared[y * width + x] = 1;
    }
  }
  for (let index = 0; index < ink.length; index++) if (cleared[index]) ink[index] = 0;
}

/** 8-connected blobs of ink. */
function findBlobs(ink: ArrayLike<number>, width: number) {
  const height = ink.length / width;
  const seen = new Uint8Array(ink.length);
  const blobs: Blob[] = [];
  for (let start = 0; start < ink.length; start++) {
    if (ink[start] === 0 || seen[start]) continue;
    seen[start] = 1;
    const blob: Blob = { minX: width, maxX: 0, minY: height, maxY: 0, pixels: [] };
    const stack = [start];
    while (stack.length > 0) {
      const index = stack.pop()!;
      const x = index % width;
      const y = (index - x) / width;
      blob.pixels.push(index);
      blob.minX = Math.min(blob.minX, x);
      blob.maxX = Math.max(blob.maxX, x);
      blob.minY = Math.min(blob.minY, y);
      blob.maxY = Math.max(blob.maxY, y);
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx;
          const ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
          const next = ny * width + nx;
          if (ink[next] > 0 && !seen[next]) {
            seen[next] = 1;
            stack.push(next);
          }
        }
      }
    }
    blobs.push(blob);
  }
  return blobs;
}

function centreX(group: Blob[]) {
  return (
    (Math.min(...group.map(({ minX }) => minX)) + Math.max(...group.map(({ maxX }) => maxX))) / 2
  );
}

/** All ink of an image as one glyph, for training. */
export function glyphOf(ink: ArrayLike<number>, width: number) {
  const blob: Blob = { minX: width, maxX: -1, minY: Infinity, maxY: -1, pixels: [] };
  for (let index = 0; index < ink.length; index++) {
    if (ink[index] === 0) continue;
    const x = index % width;
    const y = (index - x) / width;
    blob.pixels.push(index);
    blob.minX = Math.min(blob.minX, x);
    blob.maxX = Math.max(blob.maxX, x);
    blob.minY = Math.min(blob.minY, y);
    blob.maxY = Math.max(blob.maxY, y);
  }
  if (blob.pixels.length === 0) return new Float32Array(GLYPH_SIZE * GLYPH_SIZE);
  return toGlyph(ink, width, [blob]);
}

/**
 * The blobs as an MNIST glyph: scaled so the longer side is 20 pixels and placed with its centre
 * of mass in the middle of 28×28.
 */
function toGlyph(ink: ArrayLike<number>, width: number, group: Blob[]) {
  const minX = Math.min(...group.map((blob) => blob.minX));
  const maxX = Math.max(...group.map((blob) => blob.maxX));
  const minY = Math.min(...group.map((blob) => blob.minY));
  const maxY = Math.max(...group.map((blob) => blob.maxY));
  const boxWidth = maxX - minX + 1;
  const boxHeight = maxY - minY + 1;
  const own = new Float32Array(boxWidth * boxHeight);
  for (const blob of group) {
    for (const index of blob.pixels) {
      const x = index % width;
      const y = (index - x) / width;
      own[(y - minY) * boxWidth + x - minX] = ink[index];
    }
  }

  const scale = GLYPH_BOX / Math.max(boxWidth, boxHeight);
  const scaledWidth = Math.max(1, Math.round(boxWidth * scale));
  const scaledHeight = Math.max(1, Math.round(boxHeight * scale));
  const scaled = resample(own, boxWidth, boxHeight, scale, scaledWidth, scaledHeight);

  let mass = 0;
  let massX = 0;
  let massY = 0;
  for (let y = 0; y < scaledHeight; y++) {
    for (let x = 0; x < scaledWidth; x++) {
      const value = scaled[y * scaledWidth + x];
      mass += value;
      massX += value * x;
      massY += value * y;
    }
  }
  const offsetX = Math.round(GLYPH_SIZE / 2 - massX / Math.max(mass, 1e-6) - 0.5);
  const offsetY = Math.round(GLYPH_SIZE / 2 - massY / Math.max(mass, 1e-6) - 0.5);
  const glyph = new Float32Array(GLYPH_SIZE * GLYPH_SIZE);
  for (let y = 0; y < scaledHeight; y++) {
    for (let x = 0; x < scaledWidth; x++) {
      const gx = x + offsetX;
      const gy = y + offsetY;
      if (gx < 0 || gy < 0 || gx >= GLYPH_SIZE || gy >= GLYPH_SIZE) continue;
      glyph[gy * GLYPH_SIZE + gx] = scaled[y * scaledWidth + x];
    }
  }
  const max = Math.max(...glyph);
  return max > 0 ? glyph.map((value) => value / max) : glyph;
}

/** Of the digits' height, how much a strip has above them and below, where commas reach. */
const STRIP_ABOVE = 0.15;
const STRIP_BELOW = 0.35;

/**
 * The writing of a cell as one strip `height` pixels high, ink 1: without table lines, upright and
 * cut to a band around the digits, so the digits are as high in every strip. What a model reads
 * that takes the whole grade at once, without cutting it into digits. Null when nothing is written.
 */
export function strip(cell: Gray, height: number) {
  const strokes = strokesOf(cell);
  if (strokes.length === 0) return null;
  const { ink, width } = upright(strokes, cell.width);
  const blobs = findBlobs(ink, width);
  const tallest = Math.max(...blobs.map(({ minY, maxY }) => maxY - minY + 1));
  const tall = blobs.filter(({ minY, maxY }) => maxY - minY + 1 >= 0.6 * tallest);
  const top = Math.min(...tall.map(({ minY }) => minY));
  const bottom = Math.max(...tall.map(({ maxY }) => maxY));
  const minY = Math.round(top - STRIP_ABOVE * (bottom - top + 1));
  const maxY = Math.round(bottom + STRIP_BELOW * (bottom - top + 1));
  // Specks and printed text away from the digits would make the strip wider than the grade.
  const inBand = blobs.filter((blob) => blob.minY >= minY && blob.maxY <= maxY);
  const minX = Math.min(...inBand.map((blob) => blob.minX));
  const maxX = Math.max(...inBand.map((blob) => blob.maxX));
  const boxWidth = maxX - minX + 1;
  const boxHeight = maxY - minY + 1;
  const own = new Float32Array(boxWidth * boxHeight);
  for (const blob of inBand) {
    for (const index of blob.pixels) {
      const x = index % width;
      const y = (index - x) / width;
      own[(y - minY) * boxWidth + x - minX] = 1;
    }
  }
  const scale = height / boxHeight;
  const stripWidth = Math.max(1, Math.round(boxWidth * scale));
  return { width: stripWidth, data: resample(own, boxWidth, boxHeight, scale, stripWidth, height) };
}

/** Scales an image, with several samples per pixel when shrinking, so thin strokes are not lost. */
function resample(
  image: Float32Array,
  width: number,
  height: number,
  scale: number,
  scaledWidth: number,
  scaledHeight: number,
) {
  const samples = Math.max(1, Math.ceil(1 / scale));
  const scaled = new Float32Array(scaledWidth * scaledHeight);
  for (let y = 0; y < scaledHeight; y++) {
    for (let x = 0; x < scaledWidth; x++) {
      let sum = 0;
      for (let sy = 0; sy < samples; sy++) {
        for (let sx = 0; sx < samples; sx++) {
          const sourceX = Math.floor((x + (sx + 0.5) / samples) / scale);
          const sourceY = Math.floor((y + (sy + 0.5) / samples) / scale);
          sum += image[Math.min(height - 1, sourceY) * width + Math.min(width - 1, sourceX)];
        }
      }
      scaled[y * scaledWidth + x] = sum / samples ** 2;
    }
  }
  return scaled;
}
