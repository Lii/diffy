import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { merge3 } from "../src/merge";
import { diff, editScript, Interner, matches } from "../src/myers";
import { applyPatch, PatchError, unifiedDiff } from "../src/unified";
import { diffWords } from "../src/words";

function rng(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), seed | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** The textbook O(NM) LCS length, to check Myers finds a shortest edit script. */
function lcsLength(a: string[], b: string[]): number {
  const row = new Array(b.length + 1).fill(0);
  for (let i = 1; i <= a.length; i++) {
    let diag = 0;
    for (let j = 1; j <= b.length; j++) {
      const up = row[j];
      row[j] = a[i - 1] === b[j - 1] ? diag + 1 : Math.max(row[j], row[j - 1]);
      diag = up;
    }
  }
  return row[b.length];
}

function apply(a: string[], b: string[], edits: ReturnType<typeof diff>): string[] {
  const out: string[] = [];
  for (const e of edits) {
    if (e.op === "equal") out.push(...a.slice(e.aStart, e.aStart + e.count));
    if (e.op === "insert") out.push(...b.slice(e.bStart, e.bStart + e.count));
  }
  return out;
}

test("the edit script is correct and as short as possible", () => {
  const random = rng(1);
  for (let round = 0; round < 2000; round++) {
    const make = () => Array.from({ length: Math.floor(random() * 14) }, () => "abc"[Math.floor(random() * 3)]);
    const a = make();
    const b = make();
    const edits = diff(a, b);
    assert.deepEqual(apply(a, b, edits), b, `round ${round}: applying the script gives b`);
    const kept = edits.filter((e) => e.op === "equal").reduce((s, e) => s + e.count, 0);
    assert.equal(kept, lcsLength(a, b), `round ${round}: ${a.join("")} -> ${b.join("")} keeps a longest common subsequence`);
  }
});

test("matches are strictly increasing pairs of equal elements", () => {
  const random = rng(2);
  for (let round = 0; round < 300; round++) {
    const a = Int32Array.from({ length: 40 }, () => Math.floor(random() * 5));
    const b = Int32Array.from({ length: 35 }, () => Math.floor(random() * 5));
    const pairs = matches(a, b);
    pairs.forEach(([i, j], n) => {
      assert.equal(a[i], b[j]);
      if (n > 0) assert.ok(i > pairs[n - 1][0] && j > pairs[n - 1][1]);
    });
  }
  assert.deepEqual(editScript(0, 0, []), []);
});

test("large, similar files diff quickly", () => {
  const interner = new Interner();
  const a = Array.from({ length: 200_000 }, (_, i) => `line ${i}`);
  const b = a.slice();
  for (let i = 0; i < 50; i++) b[i * 4000] = `changed ${i}`;
  const started = performance.now();
  const pairs = matches(interner.intern(a), interner.intern(b));
  const ms = performance.now() - started;
  assert.equal(pairs.length, 200_000 - 50);
  assert.ok(ms < 2000, `took ${ms.toFixed(0)} ms`);
});

test("a unified diff looks exactly like diff -u's", () => {
  const a = "one\ntwo\nthree\nfour\nfive\nsix\nseven\neight\nnine\nten\n";
  const b = "one\ntwo\n3\nfour\nfive\nsix\nseven\neight\nnine\nten\neleven\n";
  assert.equal(
    unifiedDiff(a, b, { fromFile: "old.txt", toFile: "new.txt" }),
    ["--- old.txt", "+++ new.txt", "@@ -1,6 +1,6 @@", " one", " two", "-three", "+3", " four", " five", " six", "@@ -8,3 +8,4 @@", " eight", " nine", " ten", "+eleven", ""].join("\n"),
  );
  assert.equal(unifiedDiff(a, a), "", "no changes, no diff");
  assert.equal(unifiedDiff("", "x\n"), "--- a\n+++ b\n@@ -0,0 +1 @@\n+x\n");
  assert.equal(unifiedDiff("x", "x\n"), "--- a\n+++ b\n@@ -1 +1 @@\n-x\n\\ No newline at end of file\n+x\n");
});

test("diffs round-trip through applyPatch", () => {
  const random = rng(3);
  const words = ["alpha", "beta", "gamma", "delta", "", "  indented", "}"];
  const text = (n: number) => Array.from({ length: n }, () => words[Math.floor(random() * words.length)]).join("\n") + (random() < 0.3 ? "" : "\n");
  for (let round = 0; round < 500; round++) {
    const a = text(Math.floor(random() * 30));
    const b = text(Math.floor(random() * 30));
    const patch = unifiedDiff(a, b, { context: Math.floor(random() * 4) });
    assert.equal(applyPatch(a, patch), b, `round ${round}`);
  }
});

test("a patch still applies after lines are added above it, and refuses wrong context", () => {
  const a = Array.from({ length: 20 }, (_, i) => `line ${i}`).join("\n") + "\n";
  const b = a.replace("line 15\n", "line fifteen\n");
  const patch = unifiedDiff(a, b);
  const moved = "new header\nanother\n" + a;
  assert.equal(applyPatch(moved, patch), "new header\nanother\n" + b);
  assert.throws(() => applyPatch(a.replace("line 14", "edited"), patch), PatchError);
});

// The real tools are the reference: our diffs must apply with GNU patch, and
// GNU diff's output must apply with our applyPatch.
const hasTools = spawnSync("patch", ["--version"]).status === 0 && spawnSync("diff", ["--version"]).status === 0;

test("interoperates with GNU diff and patch", { skip: !hasTools && "diff and patch are not installed" }, () => {
  const dir = mkdtempSync(join(tmpdir(), "diffy-"));
  try {
    const random = rng(4);
    const pool = ["import x", "const a = 1;", "", "return a;", "}", "// note", "if (a) {", "  b();"];
    const text = (n: number) => Array.from({ length: n }, () => pool[Math.floor(random() * pool.length)]).join("\n") + (random() < 0.2 ? "" : "\n");
    for (let round = 0; round < 60; round++) {
      const a = text(5 + Math.floor(random() * 40));
      const b = text(5 + Math.floor(random() * 40));
      const [fa, fb, fp] = ["a.txt", "b.txt", "p.diff"].map((f) => join(dir, f));
      writeFileSync(fa, a);
      writeFileSync(fb, b);

      writeFileSync(fp, unifiedDiff(a, b, { fromFile: "a.txt", toFile: "b.txt" }));
      execFileSync("patch", ["-s", "-F0", fa, fp]);
      assert.equal(readFileSync(fa, "utf8"), b, `round ${round}: GNU patch applies our diff`);

      writeFileSync(fa, a);
      assert.equal(applyPatch(b, spawnSync("diff", ["-u", fb, fa], { encoding: "utf8" }).stdout), a, `round ${round}: we apply GNU's diff`);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("three-way merge keeps both sides' changes", () => {
  const base = "a\nb\nc\nd\ne\n";
  const ours = "A\nb\nc\nd\ne\n";
  const theirs = "a\nb\nc\nd\nE\nf\n";
  assert.deepEqual(merge3(base, ours, theirs), { text: "A\nb\nc\nd\nE\nf\n", conflicts: 0, clean: true });
  assert.equal(merge3(base, ours, ours).text, ours, "the same change on both sides is taken once");
});

test("clashing changes become conflict markers", () => {
  const result = merge3("x = 1\ny = 2\n", "x = 10\ny = 2\n", "x = 100\ny = 2\n", { style: "diff3" });
  assert.equal(result.conflicts, 1);
  assert.equal(result.text, "<<<<<<< ours\nx = 10\n||||||| base\nx = 1\n=======\nx = 100\n>>>>>>> theirs\ny = 2\n");
  const plain = merge3("x = 1\n", "x = 2\n", "x = 3\n", { labels: { ours: "HEAD", theirs: "feature" } });
  assert.equal(plain.text, "<<<<<<< HEAD\nx = 2\n=======\nx = 3\n>>>>>>> feature\n");
});

test("merge laws hold on random edits", () => {
  const random = rng(5);
  const text = (n: number) => Array.from({ length: n }, () => "pqrst"[Math.floor(random() * 5)]).join("\n") + "\n";
  const edit = (t: string) => t.split("\n").filter(() => random() > 0.2).map((l) => (random() < 0.15 ? l + "!" : l)).join("\n") + (random() < 0.5 ? "z\n" : "");
  for (let round = 0; round < 500; round++) {
    const base = text(Math.floor(random() * 15));
    const x = edit(base);
    assert.equal(merge3(base, x, base).text, x, "only ours changed: take ours");
    assert.equal(merge3(base, base, x).text, x, "only theirs changed: take theirs");
    assert.equal(merge3(base, x, x).text, x, "both made the same change");
    const y = edit(base);
    const result = merge3(base, x, y);
    if (result.clean) assert.ok(!result.text.includes("<<<<<<<"));
    else assert.ok(result.text.includes("<<<<<<< ours") && result.text.includes(">>>>>>> theirs"));
  }
});

test("word diffs highlight exactly what changed", () => {
  assert.deepEqual(diffWords("total = price * qty", "total = price * quantity + tax"), [
    { op: "equal", text: "total = price * " },
    { op: "delete", text: "qty" },
    { op: "insert", text: "quantity + tax" },
  ]);
  assert.deepEqual(diffWords("héllo wörld", "héllo world"), [
    { op: "equal", text: "héllo " },
    { op: "delete", text: "wörld" },
    { op: "insert", text: "world" },
  ]);
});
