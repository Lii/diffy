// Three-way merge, as in diff3 and `git merge-file`. Given a common ancestor
// and two edited versions, it keeps every change either side made, and marks
// a conflict only where both sides changed the same lines differently.
//
// The algorithm follows Khanna, Kunal and Pierce, "A Formal Investigation of
// Diff3" (2007): match the base against each side, walk forward through
// "stable" stretches where all three agree, and resolve each "unstable"
// stretch between them.

import { Interner, matches } from "./myers";
import { splitLines } from "./unified";

export interface MergeOptions {
  labels?: { ours?: string; base?: string; theirs?: string };
  /** "diff3" also shows the base text in conflicts, which makes them easier to resolve. */
  style?: "merge" | "diff3";
}

export interface MergeResult {
  text: string;
  conflicts: number;
  clean: boolean;
}

export type Chunk =
  | { kind: "stable"; lines: string[] }
  | { kind: "ours" | "theirs" | "both"; lines: string[] }
  | { kind: "conflict"; ours: string[]; base: string[]; theirs: string[] };

/** Splits the three versions into agreed, one-sided and conflicting chunks. */
export function merge3Chunks(base: string[], ours: string[], theirs: string[]): Chunk[] {
  const interner = new Interner();
  const o = interner.intern(base);
  const toOurs = new Int32Array(base.length).fill(-1);
  const toTheirs = new Int32Array(base.length).fill(-1);
  for (const [i, j] of matches(o, interner.intern(ours))) toOurs[i] = j;
  for (const [i, j] of matches(o, interner.intern(theirs))) toTheirs[i] = j;

  const chunks: Chunk[] = [];
  const push = (chunk: Chunk) => {
    const last = chunks[chunks.length - 1];
    if (chunk.kind !== "conflict" && last && last.kind === chunk.kind) (last as { lines: string[] }).lines.push(...chunk.lines);
    else chunks.push(chunk);
  };
  let iO = 0;
  let iA = 0;
  let iB = 0;
  while (true) {
    // Stable: base, ours and theirs all agree here.
    let stable = 0;
    while (iO + stable < base.length && toOurs[iO + stable] === iA + stable && toTheirs[iO + stable] === iB + stable) stable++;
    if (stable > 0) {
      push({ kind: "stable", lines: base.slice(iO, iO + stable) });
      iO += stable;
      iA += stable;
      iB += stable;
    }
    // The next base line both sides kept marks the end of the unstable stretch.
    let next = iO;
    while (next < base.length && (toOurs[next] < 0 || toTheirs[next] < 0)) next++;
    const endA = next < base.length ? toOurs[next] : ours.length;
    const endB = next < base.length ? toTheirs[next] : theirs.length;
    if (next === iO && endA === iA && endB === iB) {
      if (next >= base.length) break;
      continue;
    }
    const o0 = base.slice(iO, next);
    const a0 = ours.slice(iA, endA);
    const b0 = theirs.slice(iB, endB);
    const same = (x: string[], y: string[]) => x.length === y.length && x.every((v, i) => v === y[i]);
    if (same(a0, o0)) push({ kind: "theirs", lines: b0 });
    else if (same(b0, o0)) push({ kind: "ours", lines: a0 });
    else if (same(a0, b0)) push({ kind: "both", lines: a0 });
    else chunks.push({ kind: "conflict", ours: a0, base: o0, theirs: b0 });
    iO = next;
    iA = endA;
    iB = endB;
    if (next >= base.length) break;
  }
  return chunks;
}

/** Merges two edits of the same text, with git-style conflict markers where they clash. */
export function merge3(base: string, ours: string, theirs: string, options: MergeOptions = {}): MergeResult {
  const lines = (t: string) => {
    const { lines, missingNewline } = splitLines(t);
    if (missingNewline) lines[lines.length - 1] += "\u0000eof";
    return lines;
  };
  const labels = { ours: "ours", base: "base", theirs: "theirs", ...options.labels };
  const out: string[] = [];
  let conflicts = 0;
  const strip = (l: string) => l.replace("\u0000eof", "");
  for (const chunk of merge3Chunks(lines(base), lines(ours), lines(theirs))) {
    if (chunk.kind !== "conflict") {
      out.push(...chunk.lines);
      continue;
    }
    conflicts++;
    out.push(`<<<<<<< ${labels.ours}`, ...chunk.ours.map(strip));
    if (options.style === "diff3") out.push(`||||||| ${labels.base}`, ...chunk.base.map(strip));
    out.push("=======", ...chunk.theirs.map(strip), `>>>>>>> ${labels.theirs}`);
  }
  const last = out.length - 1;
  const text = last >= 0 && out[last].endsWith("\u0000eof") ? out.slice(0, last).concat(strip(out[last])).join("\n") : out.length ? out.map(strip).join("\n") + "\n" : "";
  return { text, conflicts, clean: conflicts === 0 };
}
