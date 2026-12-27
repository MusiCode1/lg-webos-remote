import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, realpathSync } from "node:fs";
import { resolve } from "node:path";

const git = (...args) => execFileSync("git", args, { encoding:"utf8" }).trim();
const target = "quality/hooks";
if (realpathSync(git("rev-parse","--show-toplevel")) !== realpathSync(".")) throw Error("Expected package root");
const previous = git("rev-parse","--git-path","hooks");
if (previous !== target) {
  const dir = resolve(previous);
  if (dir !== resolve(git("rev-parse","--git-common-dir"),"hooks")) throw Error("Custom Git hooks path: " + dir);
  if (existsSync(dir) && readdirSync(dir).some(f => !f.endsWith(".sample"))) {
    throw Error("Existing Git hooks found at " + dir + ". Integrate them explicitly.");
  }
  git("config","--local","core.hooksPath",target);
}
console.log("Git hooks:", git("config","--get","core.hooksPath"));
