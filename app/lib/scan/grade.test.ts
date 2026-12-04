import { describe, expect, it } from 'vitest';
import { readGrade, segment } from './grade';
import { loadReader } from './reader';
import stored from './readerModel.json';
import type { Gray } from './sheet';

type Box = [x: number, y: number, width: number, height: number];

/** A white cell with dark boxes. */
function cell(boxes: Box[]): Gray {
  const width = 200;
  const height = 100;
  const data = new Uint8Array(width * height).fill(235);
  for (const [x, y, w, h] of boxes) {
    for (let row = y; row < y + h; row++) data.fill(30, row * width + x, row * width + x + w);
  }
  return { width, height, data };
}

/** The outline of a digit, `width` wide and 50 high. */
function ring(x: number, width = 24): Box[] {
  return [
    [x, 20, width, 4],
    [x, 66, width, 4],
    [x, 20, 4, 50],
    [x + width - 4, 20, 4, 50],
  ];
}

describe('segment', () => {
  it('finds the digits and the point, not the lines of the table', () => {
    const { digits, point } = segment(
      cell([[0, 0, 200, 2], ...ring(20), [52, 64, 5, 5], ...ring(64), ...ring(100)]),
    );
    expect(digits.map((digit) => digit[0].minX)).toEqual([20, 64, 100]);
    expect(point?.minX).toBe(52);
  });

  it('takes no speck after the digits for the point', () => {
    const { digits, point } = segment(cell([...ring(20), ...ring(64), [100, 64, 5, 5]]));
    expect(digits).toHaveLength(2);
    expect(point).toBeNull();
  });

  it('removes a table line that is not quite straight', () => {
    // 2 pixels thick, 3 lower at its right end, through both digits.
    const line: Box[] = [0, 50, 100, 150].map((x, step) => [x, 55 + step, 50, 2]);
    expect(segment(cell([...ring(20), ...ring(64), ...line])).digits).toHaveLength(2);
  });

  it('cuts digits written into each other', () => {
    const touching = [20, 49, 78].flatMap((x) => ring(x, 30));
    expect(segment(cell(touching)).digits).toHaveLength(3);
  });

  it('keeps strokes of one digit together', () => {
    // Like a 4: a stroke and a separate vertical one through it.
    const { digits, point } = segment(
      cell([
        [30, 20, 4, 30],
        [30, 46, 30, 4],
        [50, 25, 4, 45],
      ]),
    );
    expect(digits).toHaveLength(1);
    expect(point).toBeNull();
  });

  it('finds nothing in an empty cell', () => {
    expect(segment(cell([[0, 98, 200, 2]])).digits).toEqual([]);
  });
});

/**
 * An oval 0, 24 wide and 30 high, as wide for its height as written ones: narrower ones are drawn
 * like no hand writes them, and the reader is not sure of them.
 */
function oval(x: number): Box[] {
  return Array.from({ length: 30 }, (_, row) => {
    const y = (row + 0.5 - 15) / 15;
    const outer = 12 * Math.sqrt(1 - y * y);
    const inner = Math.abs(y) < 0.75 ? 8 * Math.sqrt(1 - (y / 0.75) ** 2) : 0;
    const left = Math.round(12 - outer);
    const width = Math.max(1, Math.round(outer - inner));
    return [
      [x + left, 20 + row, width, 1],
      [x + 24 - left - width, 20 + row, width, 1],
    ] satisfies Box[];
  }).flat();
}

describe('readGrade', () => {
  it('reads 10.00 drawn as a bar and ovals', () => {
    const ten = cell([[24, 20, 5, 30], ...oval(42), [74, 45, 5, 5], ...oval(88), ...oval(124)]);
    expect(readGrade(loadReader(stored), ten, 2)?.value).toBe(10000);
  });

  it('finds nothing in an empty cell', () => {
    expect(readGrade(loadReader(stored), cell([[0, 98, 200, 2]]), 2)).toBeNull();
  });
});
