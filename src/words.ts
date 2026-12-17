// Word-level differences inside a changed line, for the highlighting that
// review tools draw over the exact words that changed.

import { diff } from "./myers";

export interface Segment {
  op: "equal" | "delete" | "insert";
  text: string;
}

/** Words, runs of whitespace and single punctuation marks, so "foo(bar)" is four tokens. */
export function tokenize(text: string): string[] {
  return text.match(/\s+|[\p{L}\p{N}_]+|[^\s\p{L}\p{N}_]/gu) ?? [];
}

/** The changes between two strings, word by word, with neighbouring runs of the same kind joined. */
export function diffWords(a: string, b: string): Segment[] {
  const left = tokenize(a);
  const right = tokenize(b);
  const out: Segment[] = [];
  for (const e of diff(left, right)) {
    const text = (e.op === "insert" ? right.slice(e.bStart, e.bStart + e.count) : left.slice(e.aStart, e.aStart + e.count)).join("");
    const last = out[out.length - 1];
    if (last && last.op === e.op) last.text += text;
    else out.push({ op: e.op, text });
  }
  return out;
}
