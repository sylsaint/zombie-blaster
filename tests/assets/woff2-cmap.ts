import { brotliDecompressSync } from 'node:zlib';

/**
 * Minimal WOFF2 reader: decompresses the table stream and returns every code point the font's
 * Unicode `cmap` maps to a glyph. Only `glyf`/`loca`/`hmtx` are ever transformed in WOFF2, so the
 * `cmap` table comes out of the Brotli stream byte-for-byte as in the source font.
 */

const KNOWN_TAGS = [
  'cmap', 'head', 'hhea', 'hmtx', 'maxp', 'name', 'OS/2', 'post', 'cvt ', 'fpgm', 'glyf', 'loca', 'prep', 'CFF ',
  'VORG', 'EBDT', 'EBLC', 'gasp', 'hdmx', 'kern', 'LTSH', 'PCLT', 'VDMX', 'vhea', 'vmtx', 'BASE', 'GDEF', 'GPOS',
  'GSUB', 'EBSC', 'JSTF', 'MATH', 'CBDT', 'CBLC', 'COLR', 'CPAL', 'SVG ', 'sbix', 'acnt', 'avar', 'bdat', 'bloc',
  'bsln', 'cvar', 'fdsc', 'feat', 'fmtx', 'fvar', 'gvar', 'hsty', 'just', 'lcar', 'mort', 'morx', 'opbd', 'prop',
  'trak', 'Zapf', 'Silf', 'Glat', 'Gloc', 'Feat', 'Sill',
];

interface TableEntry {
  tag: string;
  length: number;
}

function readBase128(buf: Buffer, at: { pos: number }): number {
  let value = 0;
  for (let i = 0; i < 5; i++) {
    const byte = buf.readUInt8(at.pos++);
    if (i === 0 && byte === 0x80) {
      throw new Error('woff2: UIntBase128 with leading zero');
    }
    value = value * 128 + (byte & 0x7f);
    if ((byte & 0x80) === 0) {
      return value;
    }
  }
  throw new Error('woff2: UIntBase128 longer than 5 bytes');
}

export function woff2Tables(file: Buffer): Map<string, Buffer> {
  if (file.toString('latin1', 0, 4) !== 'wOF2') {
    throw new Error('not a WOFF2 file');
  }
  if (file.toString('latin1', 4, 8) === 'ttcf') {
    throw new Error('woff2: font collections are not supported');
  }
  const numTables = file.readUInt16BE(12);
  const compressedSize = file.readUInt32BE(20);
  const at = { pos: 48 };
  const entries: TableEntry[] = [];
  for (let i = 0; i < numTables; i++) {
    const flags = file.readUInt8(at.pos++);
    const tagIndex = flags & 0x3f;
    const transform = flags >> 6;
    let tag: string;
    if (tagIndex === 63) {
      tag = file.toString('latin1', at.pos, at.pos + 4);
      at.pos += 4;
    } else {
      tag = KNOWN_TAGS[tagIndex] ?? '????';
    }
    const origLength = readBase128(file, at);
    const transformed = tag === 'glyf' || tag === 'loca' ? transform !== 3 : transform !== 0;
    const length = transformed ? readBase128(file, at) : origLength;
    entries.push({ tag, length });
  }
  const stream = brotliDecompressSync(file.subarray(at.pos, at.pos + compressedSize));
  const tables = new Map<string, Buffer>();
  let offset = 0;
  for (const { tag, length } of entries) {
    tables.set(tag, stream.subarray(offset, offset + length));
    offset += length;
  }
  return tables;
}

function format4(t: Buffer, out: Set<number>): void {
  const segX2 = t.readUInt16BE(6);
  const ends = 14;
  const starts = ends + segX2 + 2;
  const deltas = starts + segX2;
  const rangeOffsets = deltas + segX2;
  for (let s = 0; s < segX2; s += 2) {
    const end = t.readUInt16BE(ends + s);
    const start = t.readUInt16BE(starts + s);
    const delta = t.readInt16BE(deltas + s);
    const rangeOffset = t.readUInt16BE(rangeOffsets + s);
    for (let c = start; c <= end && c !== 0xffff; c++) {
      let glyph: number;
      if (rangeOffset === 0) {
        glyph = (c + delta) & 0xffff;
      } else {
        const g = t.readUInt16BE(rangeOffsets + s + rangeOffset + (c - start) * 2);
        glyph = g === 0 ? 0 : (g + delta) & 0xffff;
      }
      if (glyph !== 0) {
        out.add(c);
      }
    }
  }
}

function format12(t: Buffer, out: Set<number>): void {
  const groups = t.readUInt32BE(12);
  for (let g = 0; g < groups; g++) {
    const base = 16 + g * 12;
    const start = t.readUInt32BE(base);
    const end = t.readUInt32BE(base + 4);
    const startGlyph = t.readUInt32BE(base + 8);
    for (let c = start; c <= end; c++) {
      if (startGlyph + (c - start) !== 0) {
        out.add(c);
      }
    }
  }
}

/** Every Unicode code point with a non-.notdef glyph in the font's Windows/Unicode cmap subtables. */
export function woff2CodePoints(file: Buffer): Set<number> {
  const cmap = woff2Tables(file).get('cmap');
  if (!cmap) {
    throw new Error('woff2: no cmap table');
  }
  const out = new Set<number>();
  const count = cmap.readUInt16BE(2);
  for (let i = 0; i < count; i++) {
    const platform = cmap.readUInt16BE(4 + i * 8);
    const encoding = cmap.readUInt16BE(6 + i * 8);
    const offset = cmap.readUInt32BE(8 + i * 8);
    const unicode = platform === 0 || (platform === 3 && (encoding === 1 || encoding === 10));
    if (!unicode) {
      continue;
    }
    const sub = cmap.subarray(offset);
    const format = sub.readUInt16BE(0);
    if (format === 4) {
      format4(sub, out);
    } else if (format === 12) {
      format12(sub.subarray(0, sub.readUInt32BE(4)), out);
    }
  }
  return out;
}
