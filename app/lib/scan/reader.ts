/**
 * The model that reads a whole grade at once, trained in uteg-handwriting: convolutions turn a
 * strip of the writing into a column of features every STEP pixels, and each column tells which
 * symbol it sees, or none (CTC).
 */

/** Height of the strips it reads, see `strip`. */
export const HEIGHT = 32;
/** Pixels of the strip per column read. */
const STEP = 4;
/** Class 0 is none. A comma is read as the point. */
const SYMBOLS = '0123456789.';
/**
 * Blank pixels after the writing: trained in batches, the model nearly always saw some, and
 * misreads the last digit without.
 */
const TRAILING = 16;
/** The 2D layers' max pooling, (height, width). The 1D layers along the strip come after them. */
const POOLS = [
  [2, 2],
  [2, 2],
  [2, 1],
  [2, 1],
];
/** How many readings the decoding follows. */
const BEAM = 10;
/**
 * Softens the columns' probabilities: the model is too sure of writers it has not seen. With it,
 * about 1 in 30 of their readings at SURE are wrong, without it 1 in 12.
 */
const TEMPERATURE = 1.75;

/** Weights in PyTorch's layout, (out, in, height, width) or (out, in, width). */
type Layer = { shape: number[]; weights: Float32Array; bias: Float32Array };
export type Reader = Layer[];

/**
 * Stored as JSON with each array as base64 of signed bytes and a scale, about a quarter of the
 * size of floats and as accurate for this.
 */
type StoredArray = { scale: number; data: string };
export type StoredReader = {
  layers: { shape: number[]; weights: StoredArray; bias: StoredArray }[];
};

export function loadReader(stored: StoredReader): Reader {
  const decode = ({ scale, data }: StoredArray) =>
    Float32Array.from(atob(data), (char) => ((char.charCodeAt(0) << 24) >> 24) * scale);
  return stored.layers.map(({ shape, weights, bias }) => ({
    shape,
    weights: decode(weights),
    bias: decode(bias),
  }));
}

type Features = { channels: number; height: number; width: number; data: Float32Array };

/** For each column of the strip, the log probabilities of none and of each symbol. */
export function readStrip(reader: Reader, strip: { width: number; data: Float32Array }) {
  const width = Math.ceil(Math.max(4 * STEP, strip.width + TRAILING) / STEP) * STEP;
  let features: Features = {
    channels: 1,
    height: HEIGHT,
    width,
    data: new Float32Array(HEIGHT * width),
  };
  for (let y = 0; y < HEIGHT; y++) {
    features.data.set(strip.data.subarray(y * strip.width, (y + 1) * strip.width), y * width);
  }
  for (const [index, layer] of reader.entries()) {
    features = convolve(features, layer);
    // ReLU, except on the last layer: it gives the logits.
    if (index < reader.length - 1) {
      for (let i = 0; i < features.data.length; i++)
        features.data[i] = Math.max(features.data[i], 0);
    }
    if (index < POOLS.length) features = pool(features, POOLS[index]);
  }
  const { channels, width: columns, data } = features;
  return Array.from({ length: columns }, (_, column) => {
    const logits = Float32Array.from(
      { length: channels },
      (_, c) => data[c * columns + column] / TEMPERATURE,
    );
    const max = Math.max(...logits);
    const sum = logits.reduce((total, logit) => total + Math.exp(logit - max), 0);
    return logits.map((logit) => logit - max - Math.log(sum));
  });
}

/** A convolution with PyTorch's padding: half the kernel on each side, none for even kernels. */
function convolve(input: Features, { shape, weights, bias }: Layer): Features {
  const [out, channels, kernelHeight, kernelWidth] =
    shape.length === 4 ? shape : [shape[0], shape[1], 1, shape[2]];
  const padY = (kernelHeight - 1) >> 1;
  const padX = (kernelWidth - 1) >> 1;
  const height = input.height + 2 * padY - kernelHeight + 1;
  const width = input.width + 2 * padX - kernelWidth + 1;
  const data = new Float32Array(out * height * width);
  for (let o = 0; o < out; o++) {
    const plane = data.subarray(o * height * width, (o + 1) * height * width);
    plane.fill(bias[o]);
    for (let c = 0; c < channels; c++) {
      const source = input.data.subarray(c * input.height * input.width);
      for (let ky = 0; ky < kernelHeight; ky++) {
        for (let kx = 0; kx < kernelWidth; kx++) {
          const weight = weights[((o * channels + c) * kernelHeight + ky) * kernelWidth + kx];
          if (weight === 0) continue;
          for (let y = 0; y < height; y++) {
            const sourceY = y + ky - padY;
            if (sourceY < 0 || sourceY >= input.height) continue;
            const row = sourceY * input.width;
            const from = Math.max(0, padX - kx);
            const to = Math.min(width, input.width + padX - kx);
            for (let x = from; x < to; x++) {
              plane[y * width + x] += weight * source[row + x + kx - padX];
            }
          }
        }
      }
    }
  }
  return { channels: out, height, width, data };
}

/** Max pooling, dropping what is left over at the edge as PyTorch does. */
function pool(input: Features, [sizeY, sizeX]: number[]): Features {
  const height = Math.floor(input.height / sizeY);
  const width = Math.floor(input.width / sizeX);
  const data = new Float32Array(input.channels * height * width).fill(-Infinity);
  for (let c = 0; c < input.channels; c++) {
    for (let y = 0; y < height * sizeY; y++) {
      for (let x = 0; x < width * sizeX; x++) {
        const index = (c * height + Math.floor(y / sizeY)) * width + Math.floor(x / sizeX);
        data[index] = Math.max(data[index], input.data[(c * input.height + y) * input.width + x]);
      }
    }
  }
  return { channels: input.channels, height, width, data };
}

/**
 * The likely texts of the columns with their probabilities, by CTC prefix beam search: a text is
 * as likely as all the ways of the columns to spell it.
 */
export function decodeTexts(columns: Float32Array[]) {
  // Of each text, how likely it is to end in none and to end in its last symbol.
  let beams = new Map([['', { none: 1, symbol: 0 }]]);
  for (const column of columns) {
    const probabilities = Array.from(column, Math.exp);
    const next = new Map<string, { none: number; symbol: number }>();
    const add = (text: string, none: number, symbol: number) => {
      const beam = next.get(text) ?? { none: 0, symbol: 0 };
      next.set(text, { none: beam.none + none, symbol: beam.symbol + symbol });
    };
    for (const [text, { none, symbol }] of beams) {
      add(text, (none + symbol) * probabilities[0], 0);
      const last = text.at(-1);
      for (let index = 1; index < probabilities.length; index++) {
        const char = SYMBOLS[index - 1];
        const p = probabilities[index];
        if (char === last) {
          // The same symbol again only after a none, otherwise it is the one before.
          add(text, 0, symbol * p);
          add(text + char, 0, none * p);
        } else {
          add(text + char, 0, (none + symbol) * p);
        }
      }
    }
    beams = new Map(
      [...next].toSorted(([, a], [, b]) => b.none + b.symbol - a.none - a.symbol).slice(0, BEAM),
    );
  }
  return [...beams].map(([text, { none, symbol }]) => ({ text, probability: none + symbol }));
}

/**
 * What a text means as a grade in thousandths, or null. Without a point, the first digit is
 * whole, or the 10 when only zeros follow it: "850" is 8.50, "1000" is 10.00.
 */
export function gradeOf(text: string, precision: number) {
  const parts = text.split('.');
  if (parts.length > 2 || text.replace('.', '') === '') return null;
  const [whole, decimals] =
    parts.length === 2
      ? parts
      : /^10+$/.test(text)
        ? [text.slice(0, 2), text.slice(2)]
        : [text.slice(0, 1), text.slice(1)];
  if (whole === '' || whole.length > 2 || decimals.length > precision) return null;
  const value = Number(whole) * 1000 + Number(decimals.padEnd(3, '0'));
  return value <= 10000 ? value : null;
}
