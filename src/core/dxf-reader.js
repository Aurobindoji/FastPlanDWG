// FastPlanDWG: reads DXF group code / value pairs straight from the file's bytes.
// The file is never turned into one big string or an array of lines, and numbers are parsed
// from the bytes, so a 100 MB DXF needs little more memory than the file itself.
// SPDX-License-Identifier: GPL-3.0-or-later

const LF = 10;
const CR = 13;
const POW10 = Array.from({ length: 23 }, (_, i) => 10 ** i);

const CODEPAGES = {
  874: 'windows-874', 932: 'shift_jis', 936: 'gbk', 949: 'euc-kr', 950: 'big5',
  1250: 'windows-1250', 1251: 'windows-1251', 1252: 'windows-1252', 1253: 'windows-1253',
  1254: 'windows-1254', 1255: 'windows-1255', 1256: 'windows-1256', 1257: 'windows-1257',
  1258: 'windows-1258'
};
const DOUBLE_BYTE = new Set(['shift_jis', 'gbk', 'euc-kr', 'big5']);

export class DxfReader {
  constructor(bytes) {
    this.bytes = bytes;
    this.size = bytes.length;
    this.pos = bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf ? 3 : 0;
    this.code = -1;
    this.from = 0;   // value bytes [from, to), without the line end
    this.to = 0;
    this.utf8 = new TextDecoder('utf-8', { fatal: true });
    this.legacy = new TextDecoder('windows-1252');
    this.preferLegacy = false;
    this.words = new Map();
  }

  /** Files before AutoCAD 2007 store text in $DWGCODEPAGE, newer ones in UTF-8. */
  setEncoding(version, codepage) {
    const m = /(\d{3,4})$/.exec(codepage || '');
    const label = (m && CODEPAGES[m[1]]) || 'windows-1252';
    this.legacy = new TextDecoder(label);
    // A double-byte string can look like valid UTF-8 by accident, so there the header decides.
    this.preferLegacy = DOUBLE_BYTE.has(label) && /^AC10(0\d|1[0-8])$/.test(version || '');
  }

  /** Moves to the next pair; false (and code -1) at the end of the file. */
  next() {
    const b = this.bytes;
    const n = this.size;
    let p = this.pos;
    while (p < n) {
      // Group code line
      while (p < n && (b[p] === 32 || b[p] === 9)) p++;
      let sign = 1;
      if (b[p] === 45) { sign = -1; p++; }
      let code = 0;
      let digits = 0;
      while (p < n && b[p] >= 48 && b[p] <= 57 && digits < 6) { code = code * 10 + b[p] - 48; digits++; p++; }
      while (p < n && (b[p] === 32 || b[p] === 9)) p++;
      const clean = digits > 0 && (p >= n || b[p] === LF || b[p] === CR);
      while (p < n && b[p] !== LF && b[p] !== CR) p++;
      if (b[p] === CR) p++;
      if (b[p] === LF) p++;
      if (!clean) continue;   // damaged line: look for the next group code
      // Value line
      const from = p;
      while (p < n && b[p] !== LF && b[p] !== CR) p++;
      this.from = from;
      this.to = p;
      if (b[p] === CR) p++;
      if (b[p] === LF) p++;
      this.pos = p;
      this.code = sign * code;
      return true;
    }
    this.pos = p;
    this.code = -1;
    this.from = this.to = 0;
    return false;
  }

  num() {
    const b = this.bytes;
    const end = this.to;
    let p = this.from;
    while (p < end && b[p] <= 32) p++;
    let neg = false;
    if (b[p] === 45) { neg = true; p++; } else if (b[p] === 43) p++;
    let mantissa = 0;
    let digits = 0;
    let scale = 0;
    let c = b[p];
    while (p < end && c >= 48 && c <= 57) { mantissa = mantissa * 10 + c - 48; if (mantissa) digits++; c = b[++p]; }
    if (p < end && c === 46) {
      c = b[++p];
      while (p < end && c >= 48 && c <= 57) { mantissa = mantissa * 10 + c - 48; if (mantissa) digits++; scale++; c = b[++p]; }
    }
    // Exact up to 15 digits; anything longer or with an exponent goes to the full parser.
    if (digits > 15 || scale > 22 || (p < end && b[p] > 32)) {
      const v = Number.parseFloat(this.ascii());
      return Number.isFinite(v) ? v : 0;
    }
    const v = scale ? mantissa / POW10[scale] : mantissa;
    return neg ? -v : v;
  }

  int() {
    return Math.trunc(this.num());
  }

  ascii() {
    let s = '';
    for (let i = this.from; i < this.to; i++) s += String.fromCharCode(this.bytes[i]);
    return s.trim();
  }

  /** Upper-case keyword such as LINE or ENDSEC. */
  word() {
    return this.ascii().toUpperCase();
  }

  is(word) {
    return this.code === 0 && this.word() === word;
  }

  /** Text exactly as stored; leading blanks matter in continued MTEXT. */
  text() {
    const { bytes, from, to } = this;
    let plain = true;
    for (let i = from; i < to; i++) if (bytes[i] > 127) { plain = false; break; }
    const part = bytes.subarray(from, to);
    if (plain && to - from < 64) {
      let s = '';
      for (let i = 0; i < part.length; i++) s += String.fromCharCode(part[i]);
      return s;
    }
    if (this.preferLegacy) return this.legacy.decode(part);
    try { return this.utf8.decode(part); } catch { return this.legacy.decode(part); }
  }

  /** Names repeat a lot (layers, blocks): hand out one shared string per name. */
  name() {
    const s = this.text().trim();
    const known = this.words.get(s);
    if (known !== undefined) return known;
    if (this.words.size < 50000) this.words.set(s, s);
    return s;
  }
}
