// Unified diffs, the format of `diff -u`, `git diff` and every code review
// tool: writing them, and applying them with `patch`-style offset search.

import { diff, type Edit } from "./myers";

/**
 * Splits text into lines. A last line without a newline is marked, so that
 * "a" and "a\n" differ, and the diff can say "No newline at end of file".
 */
export function splitLines(text: string): { lines: string[]; missingNewline: boolean } {
  if (text === "") return { lines: [], missingNewline: false };
  const lines = text.split("\n");
  const missingNewline = lines[lines.length - 1] !== "";
  if (!missingNewline) lines.pop();
  return { lines, missingNewline };
}

const NO_NEWLINE = "\\ No newline at end of file";
/** Marks the final line when it has no newline, so it never matches one that does. */
const MARK = "\u0000eof";

function keyed(text: string): string[] {
  const { lines, missingNewline } = splitLines(text);
  if (missingNewline) lines[lines.length - 1] += MARK;
  return lines;
}

export interface UnifiedOptions {
  context?: number;
  fromFile?: string;
  toFile?: string;
}

/** A unified diff of two texts, or "" if they are the same. */
export function unifiedDiff(a: string, b: string, options: UnifiedOptions = {}): string {
  const context = options.context ?? 3;
  const left = keyed(a);
  const right = keyed(b);
  const edits = diff(left, right);
  const hunks = groupHunks(edits, context);
  if (hunks.length === 0) return "";

  const out = [`--- ${options.fromFile ?? "a"}`, `+++ ${options.toFile ?? "b"}`];
  const line = (prefix: string, text: string) => {
    if (text.endsWith(MARK)) out.push(prefix + text.slice(0, -MARK.length), NO_NEWLINE);
    else out.push(prefix + text);
  };
  for (const h of hunks) {
    out.push(`@@ -${range(h.aStart, h.aCount)} +${range(h.bStart, h.bCount)} @@`);
    for (const e of h.edits) {
      for (let i = 0; i < e.count; i++) {
        if (e.op === "equal") line(" ", left[e.aStart + i]);
        else if (e.op === "delete") line("-", left[e.aStart + i]);
        else line("+", right[e.bStart + i]);
      }
    }
  }
  return out.join("\n") + "\n";
}

/** GNU's convention: an empty range names the line before it, and a count of 1 is left out. */
function range(start: number, count: number): string {
  if (count === 0) return `${start},0`;
  return count === 1 ? `${start + 1}` : `${start + 1},${count}`;
}

interface Hunk {
  aStart: number;
  aCount: number;
  bStart: number;
  bCount: number;
  edits: Edit[];
}

/** Changes with up to 2 × context unchanged lines between them share a hunk. */
function groupHunks(edits: Edit[], context: number): Hunk[] {
  const hunks: Hunk[] = [];
  let current: Edit[] = [];
  const close = () => {
    let aCount = 0;
    let bCount = 0;
    for (const e of current) {
      if (e.op !== "insert") aCount += e.count;
      if (e.op !== "delete") bCount += e.count;
    }
    hunks.push({ aStart: current[0].aStart, aCount, bStart: current[0].bStart, bCount, edits: current });
    current = [];
  };
  for (let i = 0; i < edits.length; i++) {
    const e = edits[i];
    if (e.op !== "equal") {
      if (current.length === 0 && i > 0) {
        // Leading context: the end of the unchanged run before this change.
        const before = edits[i - 1];
        const keep = Math.min(before.count, context);
        current.push({ op: "equal", aStart: before.aStart + before.count - keep, bStart: before.bStart + before.count - keep, count: keep });
      }
      current.push({ ...e });
      continue;
    }
    if (current.length === 0) continue;
    if (i < edits.length - 1 && e.count <= 2 * context) {
      current.push({ ...e });
      continue;
    }
    current.push({ op: "equal", aStart: e.aStart, bStart: e.bStart, count: Math.min(e.count, context) });
    close();
  }
  if (current.length) close();
  return hunks;
}

export class PatchError extends Error {}

interface ParsedHunk {
  oldStart: number;
  oldLines: string[];
  newLines: string[];
}

/** Reads the hunks of a unified diff. File headers and other text around them are ignored. */
export function parsePatch(patch: string): ParsedHunk[] {
  const lines = patch.split("\n");
  const hunks: ParsedHunk[] = [];
  for (let i = 0; i < lines.length; i++) {
    const header = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(lines[i]);
    if (!header) continue;
    let oldLeft = header[2] === undefined ? 1 : Number(header[2]);
    let newLeft = header[4] === undefined ? 1 : Number(header[4]);
    const hunk: ParsedHunk = { oldStart: Number(header[1]) - (oldLeft === 0 ? 0 : 1), oldLines: [], newLines: [] };
    while (oldLeft > 0 || newLeft > 0) {
      i++;
      if (i >= lines.length) throw new PatchError(`hunk ${hunks.length + 1} is cut short`);
      const text = lines[i];
      const body = text.slice(1);
      const noNewline = lines[i + 1] === NO_NEWLINE;
      const value = noNewline ? body + MARK : body;
      if (text.startsWith(" ") || text === "") {
        hunk.oldLines.push(value);
        hunk.newLines.push(value);
        oldLeft--;
        newLeft--;
      } else if (text.startsWith("-")) {
        hunk.oldLines.push(value);
        oldLeft--;
      } else if (text.startsWith("+")) {
        hunk.newLines.push(value);
        newLeft--;
      } else {
        throw new PatchError(`unexpected line in hunk ${hunks.length + 1}: ${JSON.stringify(text)}`);
      }
      if (noNewline) i++;
      if (oldLeft < 0 || newLeft < 0) throw new PatchError(`hunk ${hunks.length + 1} has more lines than its header says`);
    }
    hunks.push(hunk);
  }
  return hunks;
}

/**
 * Applies a unified diff. Like `patch`, a hunk whose context has moved (because
 * lines were added or removed above it) is found by searching nearby, closest first.
 */
export function applyPatch(text: string, patch: string): string {
  const lines = keyed(text);
  const hunks = parsePatch(patch);
  let shift = 0; // how far earlier hunks have moved later lines
  let floor = 0; // hunks may not overlap what earlier hunks produced
  for (const [index, h] of hunks.entries()) {
    const expected = h.oldStart + shift;
    const at = locate(lines, h.oldLines, expected, floor);
    if (at === -1) throw new PatchError(`hunk ${index + 1} does not apply: its context was not found near line ${h.oldStart + 1}`);
    lines.splice(at, h.oldLines.length, ...h.newLines);
    shift += at - expected + h.newLines.length - h.oldLines.length;
    floor = at + h.newLines.length;
  }
  const last = lines.length - 1;
  if (last >= 0 && lines[last].endsWith(MARK)) return lines.slice(0, last).concat(lines[last].slice(0, -MARK.length)).join("\n");
  return lines.length ? lines.join("\n") + "\n" : "";
}

function locate(lines: string[], wanted: string[], expected: number, floor: number): number {
  const fits = (at: number) => {
    if (at < floor || at + wanted.length > lines.length) return false;
    for (let i = 0; i < wanted.length; i++) if (lines[at + i] !== wanted[i]) return false;
    return true;
  };
  for (let distance = 0; distance <= lines.length; distance++) {
    if (fits(expected - distance)) return expected - distance;
    if (distance && fits(expected + distance)) return expected + distance;
  }
  return -1;
}
