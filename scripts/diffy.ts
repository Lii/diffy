// diffy a.txt b.txt              unified diff, like `diff -u`
// diffy apply file.txt fix.patch apply a unified diff, like `patch`
// diffy merge ours base theirs   three-way merge, like `git merge-file -p`

import { readFileSync } from "node:fs";
import { merge3 } from "../src/merge";
import { applyPatch, unifiedDiff } from "../src/unified";

const [command, ...args] = process.argv.slice(2);
const read = (path: string) => readFileSync(path, "utf8");

if (command === "merge" && args.length === 3) {
  const [ours, base, theirs] = args;
  const result = merge3(read(base), read(ours), read(theirs), { labels: { ours, base, theirs }, style: "diff3" });
  process.stdout.write(result.text);
  process.exitCode = Math.min(result.conflicts, 127);
} else if (command === "apply" && args.length === 2) {
  process.stdout.write(applyPatch(read(args[0]), read(args[1])));
} else if (command && args.length === 1) {
  const out = unifiedDiff(read(command), read(args[0]), { fromFile: command, toFile: args[0] });
  process.stdout.write(out);
  process.exitCode = out ? 1 : 0;
} else {
  console.error("usage: diffy a b | diffy apply file patch | diffy merge ours base theirs");
  process.exitCode = 2;
}
