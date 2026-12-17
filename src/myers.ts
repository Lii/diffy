// Myers' O(ND) difference algorithm, in its linear-space form.
//
// The shortest edit script between two sequences is the shortest path through
// an edit graph where diagonal steps (matching elements) are free. Myers finds
// it by exploring paths with D edits for D = 0, 1, 2... Instead of keeping
// every step to walk back along, the linear-space version runs the search
// from both ends at once, stops where the two meet (the "middle snake"), and
// recurses on the two halves. Memory is O(N + M), time O((N + M) D), which is
// fast when the inputs are similar, as they usually are.
//
// E. W. Myers, "An O(ND) Difference Algorithm and Its Variations",
// Algorithmica 1 (1986).

export type Op = "equal" | "delete" | "insert";

/** One run of the edit script: `count` elements from `a` (equal, delete) or `b` (insert). */
export interface Edit {
  op: Op;
  aStart: number;
  bStart: number;
  count: number;
}

/**
 * The pairs (i, j) with a[i] === b[j] in a longest common subsequence,
 * in increasing order. Elements are compared with ===, so callers intern
 * strings to numbers first for speed.
 */
export function matches(a: ArrayLike<number>, b: ArrayLike<number>): [number, number][] {
  const out: [number, number][] = [];
  const size = a.length + b.length + 2;
  const forward = new Int32Array(2 * size + 2);
  const backward = new Int32Array(2 * size + 2);
  solve(a, 0, a.length, b, 0, b.length, out, forward, backward, size);
  return out;
}

function solve(
  a: ArrayLike<number>, aLo: number, aHi: number,
  b: ArrayLike<number>, bLo: number, bHi: number,
  out: [number, number][], vf: Int32Array, vb: Int32Array, offset: number,
): void {
  // Common prefix and suffix are matches for free, and trimming them means
  // what is left starts and ends with a difference.
  const prefixStart = aLo;
  while (aLo < aHi && bLo < bHi && a[aLo] === b[bLo]) {
    aLo++;
    bLo++;
  }
  for (let i = prefixStart; i < aLo; i++) out.push([i, bLo - (aLo - i)]);
  let suffix = 0;
  while (aLo < aHi - suffix && bLo < bHi - suffix && a[aHi - 1 - suffix] === b[bHi - 1 - suffix]) suffix++;
  aHi -= suffix;
  bHi -= suffix;

  if (aLo < aHi && bLo < bHi) {
    const [x0, y0, x1, y1] = middleSnake(a, aLo, aHi, b, bLo, bHi, vf, vb, offset);
    solve(a, aLo, aLo + x0, b, bLo, bLo + y0, out, vf, vb, offset);
    for (let i = 0; i < x1 - x0; i++) out.push([aLo + x0 + i, bLo + y0 + i]);
    solve(a, aLo + x1, aHi, b, bLo + y1, bHi, out, vf, vb, offset);
  }
  for (let i = 0; i < suffix; i++) out.push([aHi + i, bHi + i]);
}

/**
 * Finds the middle snake of an optimal path: the stretch of matches where
 * the forward and backward searches overlap. Returns its start and end,
 * relative to (aLo, bLo).
 */
function middleSnake(
  a: ArrayLike<number>, aLo: number, aHi: number,
  b: ArrayLike<number>, bLo: number, bHi: number,
  vf: Int32Array, vb: Int32Array, offset: number,
): [number, number, number, number] {
  const n = aHi - aLo;
  const m = bHi - bLo;
  const delta = n - m;
  const odd = (delta & 1) === 1;
  const max = Math.ceil((n + m) / 2);
  // vf[offset + k]: furthest x reached on diagonal k (x - y = k) from the start.
  // vb[offset + k]: furthest distance reached on diagonal k from the end, in reversed coordinates.
  vf[offset + 1] = 0;
  vb[offset + 1] = 0;

  for (let d = 0; d <= max; d++) {
    for (let k = -d; k <= d; k += 2) {
      let x = k === -d || (k !== d && vf[offset + k - 1] < vf[offset + k + 1]) ? vf[offset + k + 1] : vf[offset + k - 1] + 1;
      let y = x - k;
      const xStart = x;
      const yStart = y;
      while (x < n && y < m && a[aLo + x] === b[bLo + y]) {
        x++;
        y++;
      }
      vf[offset + k] = x;
      // With an odd delta the paths can first meet on a forward step.
      if (odd && k >= delta - (d - 1) && k <= delta + (d - 1) && x + vb[offset + delta - k] >= n) {
        return [xStart, yStart, x, y];
      }
    }
    for (let k = -d; k <= d; k += 2) {
      let x = k === -d || (k !== d && vb[offset + k - 1] < vb[offset + k + 1]) ? vb[offset + k + 1] : vb[offset + k - 1] + 1;
      let y = x - k;
      const xStart = x;
      const yStart = y;
      while (x < n && y < m && a[aHi - 1 - x] === b[bHi - 1 - y]) {
        x++;
        y++;
      }
      vb[offset + k] = x;
      // With an even delta they first meet on a backward step.
      if (!odd && k >= delta - d && k <= delta + d && x + vf[offset + delta - k] >= n) {
        return [n - x, m - y, n - xStart, m - yStart];
      }
    }
  }
  throw new Error("unreachable: the searches always meet");
}

/** Turns matched pairs into runs of equal, deleted and inserted elements. */
export function editScript(aLength: number, bLength: number, pairs: [number, number][]): Edit[] {
  const edits: Edit[] = [];
  const push = (op: Op, aStart: number, bStart: number, count: number) => {
    if (count === 0) return;
    const last = edits[edits.length - 1];
    if (last && last.op === op) last.count += count;
    else edits.push({ op, aStart, bStart, count });
  };
  let i = 0;
  let j = 0;
  for (const [mi, mj] of [...pairs, [aLength, bLength] as [number, number]]) {
    push("delete", i, j, mi - i);
    push("insert", mi, j, mj - j);
    if (mi < aLength) push("equal", mi, mj, 1);
    i = mi + 1;
    j = mj + 1;
  }
  return edits;
}

/** Maps equal values to equal small integers, shared across calls. */
export class Interner {
  private readonly ids = new Map<string, number>();

  intern(items: readonly string[]): Int32Array {
    const out = new Int32Array(items.length);
    for (let i = 0; i < items.length; i++) {
      let id = this.ids.get(items[i]);
      if (id === undefined) this.ids.set(items[i], (id = this.ids.size));
      out[i] = id;
    }
    return out;
  }
}

/** The shortest edit script turning `a` into `b`. */
export function diff(a: readonly string[], b: readonly string[]): Edit[] {
  const interner = new Interner();
  return editScript(a.length, b.length, matches(interner.intern(a), interner.intern(b)));
}
