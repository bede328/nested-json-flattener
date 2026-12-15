import { readdirSync, readFileSync, writeFileSync, openSync, writeSync, closeSync } from 'node:fs';

const inDir = process.env.MAKEFUN_INPUT_DIR || '/input';
const outDir = process.env.MAKEFUN_OUTPUT_DIR || '/output';
let name = '';
for (const f of readdirSync(inDir)) if (f.endsWith('.in')) { name = f; break; }
const rows = JSON.parse(readFileSync(inDir + '/' + name, 'utf8'));
const outPath = outDir + '/' + name.slice(0, -3) + '.out';

const Q = /[",\n\r]/;
const colIdx = Object.create(null);
const names = [];
const idxs = [], texts = [], starts = [0];
let cellChars = 0;
const root = { name: '', idx: -1, kids: Object.create(null), dotted: false };

function walk(obj, node) {
  for (const k in obj) {
    const v = obj[k];
    let ch = node.kids[k];
    if (ch === undefined) {
      ch = { name: node.name ? node.name + '.' + k : k, idx: -1, kids: Object.create(null), dotted: node.dotted || k.indexOf('.') >= 0 };
      node.kids[k] = ch;
    }
    const t = typeof v;
    if (t === 'object' && v !== null && !Array.isArray(v)) { walk(v, ch); continue; }
    let idx = ch.idx;
    if (idx < 0) {
      idx = colIdx[ch.name];
      if (idx === undefined) { idx = names.length; colIdx[ch.name] = idx; names.push(ch.name); }
      if (!ch.dotted) ch.idx = idx;
    }
    if (v === null || v === '') continue;
    let c;
    if (t === 'string') c = Q.test(v) ? (v.indexOf('"') < 0 ? '"' + v + '"' : '"' + v.replace(/"/g, '""') + '"') : v;
    else if (t === 'number') c = '' + v;
    else if (t === 'boolean') c = v ? 'true' : 'false';
    else { const s = JSON.stringify(v); c = (s.indexOf(',') >= 0 || s.indexOf('"') >= 0) ? '"' + s.replace(/"/g, '""') + '"' : s; }
    idxs.push(idx); texts.push(c); cellChars += c.length;
  }
}
for (let r = 0; r < rows.length; r++) { walk(rows[r], root); starts.push(idxs.length); }

const nc = names.length, nrows = rows.length;
const sorted = names.slice().sort();
const pos = new Int32Array(nc);
let header = '';
for (let p = 0; p < nc; p++) {
  pos[colIdx[sorted[p]]] = p;
  if (p) header += ',';
  const s = sorted[p];
  header += Q.test(s) ? (s.indexOf('"') < 0 ? '"' + s + '"' : '"' + s.replace(/"/g, '""') + '"') : s;
}
header += '\n';

if (nc > 32 && (idxs.length === 0 || nc * nrows > idxs.length * 32)) {
  // Sparse table: most output bytes are commas. Fill them in a preallocated
  // buffer (capacity is a proven upper bound: <=3 UTF-8 bytes per UTF-16 unit).
  const buf = Buffer.allocUnsafe(header.length * 3 + cellChars * 3 + nrows * (nc + 1) + 64);
  let off = buf.write(header, 0);
  for (let r = 0; r < nrows; r++) {
    const s = starts[r], e = starts[r + 1];
    for (let i = s + 1; i < e; i++) {
      const idx = idxs[i], tx = texts[i], p = pos[idx];
      let j = i - 1;
      while (j >= s && pos[idxs[j]] > p) { idxs[j + 1] = idxs[j]; texts[j + 1] = texts[j]; j--; }
      idxs[j + 1] = idx; texts[j + 1] = tx;
    }
    let prev = -1;
    for (let i = s; i < e; i++) {
      const p = pos[idxs[i]];
      const gap = prev < 0 ? p : p - prev;
      if (gap === 1) buf[off++] = 44;
      else if (gap > 1) { buf.fill(44, off, off + gap); off += gap; }
      off += buf.write(texts[i], off);
      prev = p;
    }
    const tail = prev < 0 ? (nc > 0 ? nc - 1 : 0) : nc - 1 - prev;
    if (tail === 1) buf[off++] = 44;
    else if (tail > 1) { buf.fill(44, off, off + tail); off += tail; }
    buf[off++] = 10;
  }
  writeFileSync(outPath, buf.subarray(0, off));
} else {
  const COMMA = [''];
  for (let i = 1; i <= 1024; i++) COMMA.push(COMMA[i - 1] + ',');
  const commas = (k) => (k <= 1024 ? COMMA[k] : ','.repeat(k));
  const fd = openSync(outPath, 'w');
  let out = header;
  const denseMode = nc <= (nrows ? (idxs.length / nrows) * 6 : 0);
  const dense = denseMode ? new Array(nc) : null;
  for (let r = 0; r < nrows; r++) {
    const s = starts[r], e = starts[r + 1];
    let prev = -1;
    if (denseMode) {
      for (let i = s; i < e; i++) dense[pos[idxs[i]]] = texts[i];
      for (let p = 0; p < nc; p++) {
        const c = dense[p];
        if (c !== undefined) { out += commas(prev < 0 ? p : p - prev); out += c; prev = p; dense[p] = undefined; }
      }
    } else {
      for (let i = s + 1; i < e; i++) {
        const idx = idxs[i], tx = texts[i], p = pos[idx];
        let j = i - 1;
        while (j >= s && pos[idxs[j]] > p) { idxs[j + 1] = idxs[j]; texts[j + 1] = texts[j]; j--; }
        idxs[j + 1] = idx; texts[j + 1] = tx;
      }
      for (let i = s; i < e; i++) {
        const p = pos[idxs[i]];
        out += commas(prev < 0 ? p : p - prev);
        out += texts[i];
        prev = p;
      }
    }
    out += commas(prev < 0 ? (nc > 0 ? nc - 1 : 0) : nc - 1 - prev) + '\n';
    if (out.length >= 16384) { writeSync(fd, out); out = ''; }
  }
  if (out) writeSync(fd, out);
  closeSync(fd);
}
process.exit(0);
// Hybrid output: sparse rows ride a comma-run rope, dense rows a preallocated Buffer.
