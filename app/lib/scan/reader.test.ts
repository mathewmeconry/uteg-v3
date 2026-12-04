import { describe, expect, it } from 'vitest';
import { decodeTexts, gradeOf } from './reader';

/** A column of log probabilities, mostly for `symbol` (index into none and "0123456789."). */
function column(symbol: number, share = 0.9) {
  return Float32Array.from({ length: 12 }, (_, index) =>
    Math.log(index === symbol ? share : (1 - share) / 11),
  );
}

describe('decodeTexts', () => {
  it('drops repeats and nones, and keeps a symbol twice with a none between', () => {
    const [best] = decodeTexts([
      column(10),
      column(10),
      column(0),
      column(11),
      column(4),
      column(0),
      column(4),
    ]);
    expect(best.text).toBe('9.33');
  });

  it('adds up the ways to spell a text', () => {
    const texts = decodeTexts([column(9, 0.5), column(9, 0.5)]);
    const eight = texts.find(({ text }) => text === '8')!;
    // "8 8" alone is 0.25, "8 -" and "- 8" spell it as well.
    expect(eight.probability).toBeGreaterThan(0.25);
  });
});

describe('gradeOf', () => {
  it('reads the point, or takes the first digit as whole', () => {
    expect(gradeOf('9.35', 2)).toBe(9350);
    expect(gradeOf('935', 2)).toBe(9350);
    expect(gradeOf('8', 2)).toBe(8000);
  });

  it('takes 10 followed by zeros for 10', () => {
    expect(gradeOf('1000', 2)).toBe(10000);
    expect(gradeOf('10.0', 2)).toBe(10000);
    expect(gradeOf('105', 2)).toBe(1050);
  });

  it('gives up on more than 10, too many decimals or points', () => {
    expect(gradeOf('11.0', 2)).toBeNull();
    expect(gradeOf('9.355', 2)).toBeNull();
    expect(gradeOf('9.3.5', 2)).toBeNull();
    expect(gradeOf('.', 2)).toBeNull();
  });
});
