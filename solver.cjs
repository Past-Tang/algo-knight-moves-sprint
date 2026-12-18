const { readdirSync, readFileSync, writeFileSync } = process.getBuiltinModule
  ? process.getBuiltinModule('node:fs')
  : require('node:fs');

const DR = [-2, -2, -1, -1, 1, 1, 2, 2];
const DC = [-1, 1, -2, 2, -2, 2, -1, 1];

function hasAnyMove(buf, gs, n, stride, r, c) {
  for (let k = 0; k < 8; k++) {
    const nr = r + DR[k], nc = c + DC[k];
    if (nr >= 0 && nr < n && nc >= 0 && nc < n && (buf[gs + nr * stride + nc] & 4) !== 0) return true;
  }
  return false;
}

// Zero-hash, in-place bit-7 visited, centerline-guided Zero-Slack (f === hp0) DFS.
// Every step strictly decreases the exact parity-tight admissible knight lower bound hp,
// so reaching E proves exact optimality (ans === hp0). Aborts after 64 stalls (<0.03 ms).
function zeroSlackDFS(buf, gs, n, stride, sr, sc, er, ec, dx0, dy0) {
  let hp0 = (dx0 + 1) >> 1;
  const hy0 = (dy0 + 1) >> 1;
  if (hy0 > hp0) hp0 = hy0;
  const hs0 = ((dx0 + dy0 + 2) * 10923) >> 15;
  if (hs0 > hp0) hp0 = hs0;
  hp0 += (hp0 ^ dx0 ^ dy0) & 1;

  const stk = new Int32Array(3072);
  const vis = new Int32Array(4608);
  const sOff = gs + sr * stride + sc;
  const ePack = (er << 11) | ec;
  buf[sOff] |= 128;
  vis[0] = sOff;
  stk[0] = (sr << 11) | sc;
  let top = 1, vLen = 1, minH = hp0 + 1, stalls = 0;

  while (top > 0) {
    const u = stk[--top];
    const r = u >>> 11, c = u & 2047;
    const udx = r > er ? r - er : er - r;
    const udy = c > ec ? c - ec : ec - c;
    let hu = (udx + 1) >> 1;
    const huy = (udy + 1) >> 1;
    if (huy > hu) hu = huy;
    const hus = ((udx + udy + 2) * 10923) >> 15;
    if (hus > hu) hu = hus;
    hu += (hu ^ udx ^ udy) & 1;

    if (hu < minH) minH = hu;
    else if (++stalls > 64) break;

    const sRow = r <= er ? 1 : -1;
    const sCol = c <= ec ? 1 : -1;
    let rA, cA, rB, cB;
    if (udx >= udy) {
      rA = sRow; cA = sCol + sCol;
      rB = sRow + sRow; cB = sCol;
    } else {
      rA = sRow + sRow; cA = sCol;
      rB = sRow; cB = sCol + sCol;
    }

    for (let k = 0; k < 8; k++) {
      let nr, nc;
      if (k === 6) {
        nr = r + rA; nc = c + cA;
      } else if (k === 7) {
        nr = r + rB; nc = c + cB;
      } else {
        nr = r + DR[k]; nc = c + DC[k];
        if ((nr === r + rA && nc === c + cA) || (nr === r + rB && nc === c + cB)) continue;
      }
      if (nr < 0 || nr >= n || nc < 0 || nc >= n) continue;
      const o = gs + nr * stride + nc;
      const b = buf[o];
      if (b >= 128 || (b & 4) === 0) continue;
      const pack = (nr << 11) | nc;
      if (pack === ePack) return hp0;

      const ndx = nr > er ? nr - er : er - nr;
      const ndy = nc > ec ? nc - ec : ec - nc;
      let hv = (ndx + 1) >> 1;
      const hy = (ndy + 1) >> 1;
      if (hy > hv) hv = hy;
      const hs = ((ndx + ndy + 2) * 10923) >> 15;
      if (hs > hv) hv = hs;
      hv += (hv ^ ndx ^ ndy) & 1;
      if (hv >= hu) continue;

      if (vLen >= 4608 || top >= 3072) { stalls = 65; break; }
      buf[o] = b | 128;
      vis[vLen++] = o;
      stk[top++] = pack;
    }
    if (stalls > 64) break;
  }

  for (let i = 0; i < vLen; i++) buf[vis[i]] &= 127;
  return -2;
}

function tagBorder(buf, gs, n, stride) {
  const n1 = n - 1, n2 = n - 2;
  for (let r = 0; r < n; r++) {
    if (r === 2 && n > 4) r = n2;
    const base = gs + r * stride;
    for (let c = 0; c < n; c++) buf[base + c] |= 128;
  }
  for (let r = 2; r < n2; r++) {
    const base = gs + r * stride;
    buf[base] |= 128;
    buf[base + 1] |= 128;
    buf[base + n2] |= 128;
    buf[base + n1] |= 128;
  }
}

// Border-tagged zero-copy layer-swapped BFS directly on raw Buffer (E -> S).
// Bit 2 (& 4): open unvisited ('.' = 46, target = 69).
// Bit 6 (& 64): target reached (69 or 197).
// Bit 7 (& 128): 2-cell border cell -> sign-tagged negative in queue for slow-path bounds check.
function solveInplaceBFS(buf, gs, n, stride, sr, sc, er, ec) {
  const sAbs = gs + sr * stride + sc;
  const eAbs = gs + er * stride + ec;

  // Tiny S-pocket check (<=128 cells) catches isolated S pockets before exploring from E
  if (n > 8) {
    const pQ = new Int32Array(160);
    const pOff = new Int32Array(160);
    buf[sAbs] = 0;
    pQ[0] = (sr << 11) | sc;
    pOff[0] = sAbs;
    let ph = 0, pt = 1, pd = 1, pl = 1;
    while (ph < pt && pt < 128) {
      const u = pQ[ph++];
      const r = u >>> 11, c = u & 2047;
      for (let k = 0; k < 8; k++) {
        const nr = r + DR[k], nc = c + DC[k];
        if (nr < 0 || nr >= n || nc < 0 || nc >= n) continue;
        const o = gs + nr * stride + nc;
        const b = buf[o];
        if (b & 4) {
          if (o === eAbs) return pd;
          buf[o] = 0;
          pOff[pt] = o;
          pQ[pt++] = (nr << 11) | nc;
          if (pt >= 128) break;
        }
      }
      if (ph === pl) { pd++; pl = pt; }
    }
    if (ph === pt) return -1;
    for (let i = 1; i < pt; i++) buf[pOff[i]] = 46;
  }

  buf[sAbs] = 69;
  buf[eAbs] = 0;
  tagBorder(buf, gs, n, stride);

  const n2 = n - 2;
  const maxCells = n * n;
  const cap = maxCells < 32768 ? maxCells : 32768;
  let cur = new Int32Array(cap);
  let nxt = new Int32Array(cap);
  const eBorder = er < 2 || er >= n2 || ec < 2 || ec >= n2;
  cur[0] = eBorder ? (eAbs | -2147483648) : eAbs;
  let curLen = 1, dist = 1;

  const s2 = stride + stride;
  const d0 = -s2 - 1, d1 = -s2 + 1, d2 = -stride - 2, d3 = -stride + 2;
  const d4 = stride - 2, d5 = stride + 2, d6 = s2 - 1, d7 = s2 + 1;

  while (curLen > 0) {
    if (curLen > (nxt.length >>> 3) && nxt.length < maxCells) {
      const need = curLen << 3;
      let nc = nxt.length;
      while (nc < need && nc < maxCells) nc <<= 1;
      nxt = new Int32Array(nc < maxCells ? nc : maxCells);
    }
    let nLen = 0;
    for (let i = 0; i < curLen; i++) {
      const u = cur[i];
      if (u >= 0) {
        let o = u + d0, b = buf[o]; if (b & 4) { if (b & 64) return dist; buf[o] = 0; nxt[nLen++] = o | ((b & 128) << 24); }
        o = u + d1; b = buf[o]; if (b & 4) { if (b & 64) return dist; buf[o] = 0; nxt[nLen++] = o | ((b & 128) << 24); }
        o = u + d2; b = buf[o]; if (b & 4) { if (b & 64) return dist; buf[o] = 0; nxt[nLen++] = o | ((b & 128) << 24); }
        o = u + d3; b = buf[o]; if (b & 4) { if (b & 64) return dist; buf[o] = 0; nxt[nLen++] = o | ((b & 128) << 24); }
        o = u + d4; b = buf[o]; if (b & 4) { if (b & 64) return dist; buf[o] = 0; nxt[nLen++] = o | ((b & 128) << 24); }
        o = u + d5; b = buf[o]; if (b & 4) { if (b & 64) return dist; buf[o] = 0; nxt[nLen++] = o | ((b & 128) << 24); }
        o = u + d6; b = buf[o]; if (b & 4) { if (b & 64) return dist; buf[o] = 0; nxt[nLen++] = o | ((b & 128) << 24); }
        o = u + d7; b = buf[o]; if (b & 4) { if (b & 64) return dist; buf[o] = 0; nxt[nLen++] = o | ((b & 128) << 24); }
      } else {
        const rel = (u & 0x7fffffff) - gs;
        const r = (rel / stride) | 0;
        const c = rel - r * stride;
        for (let k = 0; k < 8; k++) {
          const nr = r + DR[k], nc = c + DC[k];
          if (nr < 0 || nr >= n || nc < 0 || nc >= n) continue;
          const o = gs + nr * stride + nc;
          const b = buf[o];
          if (b & 4) { if (b & 64) return dist; buf[o] = 0; nxt[nLen++] = o | ((b & 128) << 24); }
        }
      }
    }
    const tmp = cur;
    cur = nxt;
    nxt = tmp;
    curLen = nLen;
    dist++;
  }
  return -1;
}

function solve(buf) {
  let pos = 0, n = 0;
  while (pos < buf.length) {
    const ch = buf[pos++];
    if (ch === 10) break;
    if (ch >= 48 && ch <= 57) n = n * 10 + (ch - 48);
  }
  if (n < 2) return -1;

  const gs = pos;
  const stride = buf[gs + n] === 13 ? n + 2 : n + 1;
  const sAbs = buf.indexOf(83, gs);
  const eAbs = buf.indexOf(69, gs);
  if (sAbs === -1 || eAbs === -1) return -1;
  if (sAbs === eAbs) return 0;

  const sOff = sAbs - gs;
  const eOff = eAbs - gs;
  const sr = (sOff / stride) | 0;
  const sc = sOff - sr * stride;
  const er = (eOff / stride) | 0;
  const ec = eOff - er * stride;

  const dx = sr > er ? sr - er : er - sr;
  const dy = sc > ec ? sc - ec : ec - sc;
  if ((dx === 1 && dy === 2) || (dx === 2 && dy === 1)) return 1;

  if (!hasAnyMove(buf, gs, n, stride, sr, sc) || !hasAnyMove(buf, gs, n, stride, er, ec)) return -1;

  const zs = zeroSlackDFS(buf, gs, n, stride, sr, sc, er, ec, dx, dy);
  if (zs !== -2) return zs;

  return solveInplaceBFS(buf, gs, n, stride, sr, sc, er, ec);
}

const inDir = process.env.MAKEFUN_INPUT_DIR || '/input';
const outDir = process.env.MAKEFUN_OUTPUT_DIR || '/output';
const inPrefix = inDir.endsWith('/') || inDir.endsWith('\\') ? inDir : inDir + '/';
const outPrefix = outDir.endsWith('/') || outDir.endsWith('\\') ? outDir : outDir + '/';
const files = readdirSync(inDir);

for (let i = 0; i < files.length; i++) {
  const name = files[i];
  if (!name.endsWith('.in')) continue;
  const ans = solve(readFileSync(inPrefix + name));
  writeFileSync(outPrefix + name.slice(0, -3) + '.out', ans + '\n');
}
