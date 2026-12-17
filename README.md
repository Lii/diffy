# diffy

[![CI](https://github.com/Lii/diffy/actions/workflows/ci.yml/badge.svg)](https://github.com/Lii/diffy/actions/workflows/ci.yml)

The machinery behind `git diff`, `patch` and `git merge`, written from scratch in TypeScript with no dependencies: Myers' diff algorithm in linear space, unified diffs that are byte-for-byte compatible with GNU `diff -u` and apply with GNU `patch`, a diff3 three-way merge with conflict markers, and word-level diffs for highlighting what changed inside a line.

```ts
import { unifiedDiff, applyPatch } from "./src/unified";
import { merge3 } from "./src/merge";
import { diffWords } from "./src/words";

unifiedDiff(before, after, { fromFile: "a/app.ts", toFile: "b/app.ts" });
applyPatch(text, patch);                    // finds hunks even if lines moved, like patch
merge3(base, ours, theirs, { style: "diff3" }); // { text, conflicts, clean }
diffWords("price * qty", "price * quantity"); // [{ op: "equal", text: "price * " }, ...]
```

```
$ npm run diffy -- merge ours.txt base.txt theirs.txt
<<<<<<< ours.txt
x = 10
||||||| base.txt
x = 1
=======
x = 100
>>>>>>> theirs.txt
y = 2
```

## How it works

**Diff.** The shortest way to turn one file into another is the shortest path through an edit graph in which matching lines are free diagonal steps. Myers' algorithm explores paths with 0, 1, 2... edits, so its cost grows with the number of differences rather than the size of the files: two similar 200,000-line files diff in about a seventh of a second. The linear-space version searches from both ends at once, finds where the two searches meet (the "middle snake"), and recurses on each half, so memory stays proportional to the input instead of to input × edits. Lines are interned to integers first, so comparisons are integer comparisons.

**Unified diffs.** Changes within six lines of each other share a hunk with three lines of context either side, hunk headers follow GNU's conventions (an empty range names the line before it, a count of one is left out), and a missing newline at the end of a file is kept and reported with `\ No newline at end of file`, so `a` and `a\n` really are different.

**Patching.** Like `patch`, a hunk whose context has moved because lines were added or removed above it is found by searching outwards from where it should be, nearest first. A hunk whose context is not there at all is refused rather than applied in the wrong place.

**Three-way merge.** The base is matched against each side. Where all three agree the text is stable. Between stable stretches, if only one side changed something, that change is taken; if both made the same change it is taken once; if they changed it differently, it is a conflict, marked the way git marks them (optionally with the base text in the middle, diff3 style). The approach follows Khanna, Kunal and Pierce's formal study of diff3.

## How it is tested

- **Shortest, not just correct.** For 2,000 random pairs of sequences, applying the edit script must produce the target, and the number of kept elements must equal the longest common subsequence computed by the textbook O(NM) dynamic programme. A diff that is merely valid would fail.
- **Against the real tools.** Random files are diffed by diffy and applied with GNU `patch`, and diffed by GNU `diff -u` and applied by diffy, and the results must match exactly. One test checks diffy's output byte for byte against `diff -u`'s.
- **Round trips.** 500 random pairs of files, with and without final newlines and with context from 0 to 3 lines, must survive `applyPatch(a, unifiedDiff(a, b)) === b`.
- **Merge laws.** For 500 random edits: if only one side changed, the result is that side; if both made the same change, the result is that change; and conflicts are always marked.
- **Speed.** Two 200,000-line files with 50 changed lines must diff in under two seconds; it takes a fraction of that.

## Run it

```sh
npm install
npm run diffy -- old.txt new.txt               # unified diff; exit code 1 if they differ
npm run diffy -- apply file.txt change.patch   # apply a patch
npm run diffy -- merge ours base theirs        # exit code = number of conflicts
npm test
```

## Layout

```
src/myers.ts    linear-space Myers diff, edit scripts, interning
src/unified.ts  unified diffs: writing, parsing and applying
src/merge.ts    diff3 three-way merge
src/words.ts    word-level diffs
scripts/diffy.ts the command line
```
