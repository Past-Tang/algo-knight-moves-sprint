# Knight Moves Sprint Solver

[![make.fun bounty](https://make.fun/badge/u-lively-lynx-61-5453-knight-moves-sprint-650de016.svg)](https://make.fun/bounty/u-lively-lynx-61-5453-knight-moves-sprint-650de016)
[![rank](https://make.fun/badge/u-lively-lynx-61-5453-knight-moves-sprint-650de016/Past-Tang/algo-knight-moves-sprint/rank.svg)](https://make.fun/bounty/u-lively-lynx-61-5453-knight-moves-sprint-650de016)
[![reward](https://make.fun/badge/u-lively-lynx-61-5453-knight-moves-sprint-650de016/Past-Tang/algo-knight-moves-sprint/reward.svg)](https://make.fun/bounty/u-lively-lynx-61-5453-knight-moves-sprint-650de016)

Ultra-low-CPU exact Node.js 22 solver for [Knight Moves Sprint](https://make.fun/bounty/u-lively-lynx-61-5453-knight-moves-sprint-650de016) (`u-lively-lynx-61-5453-knight-moves-sprint-650de016`), computing the minimum number of knight moves from `S` to `E` on an `N × N` blocked grid (`2 ≤ N ≤ 2000`), or `-1` when unreachable.

## Architecture & Optimizations

1. **Near-Zero Cold-Start & JIT Overhead (`main.ts` -> `solver.cjs`)**
   - `main.ts` is a 1-line CommonJS entrypoint (`require('./solver.cjs');`), bypassing Node's built-in `amaro` TypeScript WASM stripper on the solver code and avoiding ESM loader overhead.
   - Uses `process.getBuiltinModule('node:fs')` directly with no `node:path` dependency.
   - Locates `S` and `E` via native C++ SIMD `Buffer.prototype.indexOf`.

2. **Exact O(1) Trivial & Dead-End Fast Paths**
   - Instant `1`-move check (`{|Δr|, |Δc|} = {1, 2}`).
   - Instant degree-0 check around both `S` and `E` (`-1` in microseconds when either endpoint is trapped).

3. **Centerline Zero-Slack DFS (`f === hp0`)**
   - Uses the exact parity-tight admissible knight distance lower bound:
     $$h_p(dx, dy) = h + ((h \oplus dx \oplus dy) \mathbin{\&} 1), \quad h = \max\left(\lceil dx/2 \rceil, \lceil dy/2 \rceil, \lceil (dx+dy)/3 \rceil\right)$$
     computed division-free via fixed-point multiplication `((dx + dy + 2) * 10923) >> 15`.
   - Walks strictly along `h_p`-decreasing moves guided toward the centerline, marking visited cells in-place using unused ASCII bit 7 (`| 128`) with zero hash-table overhead.
   - Proves exact optimality on open and edge-to-edge grids in ~`hp0` pops (< 1 ms) and aborts after 64 stalls (< 0.03 ms, restoring bit 7 cleanly) on obstructed mazes.

4. **Zero-Copy Border-Tagged Layer-Swapped In-Place BFS**
   - Runs a quick ≤128-node pocket probe from `S` to catch small disconnected `S` pockets immediately, then runs layer-swapped BFS directly on the raw input `Buffer` from `E` toward `S` (terminating rapidly when `E` sits inside a closed walled square).
   - Exploits ASCII bit 2 (`& 4`) to classify `.` (`0x2E`) and target (`0x45`) vs `#` (`0x23`), `\n` (`0x0A`), and visited (`0x00`) in one bitmask test—eliminating grid allocation, grid copying, and `dist[]` arrays entirely.
   - Pre-tags only the 2-cell border (`8N` bytes) with bit 7 (`| 128`) and propagates that bit branchlessly into bit 31 of queued offsets (`o | ((b & 128) << 24)`), giving 99.5% of interior expansions zero bounds checks and zero `(r, c)` coordinate math while keeping exact `Int32` layer buffers (`256 KB` initial footprint, doubling on demand).

## Usage

```bash
MAKEFUN_INPUT_DIR=/input MAKEFUN_OUTPUT_DIR=/output node main.ts
```

## License

[MIT](./LICENSE)
