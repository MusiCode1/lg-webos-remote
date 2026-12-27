import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, cpSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { createInstrumenter } from "istanbul-lib-instrument";
import { mutations, trackedBuild } from "./project.mjs";
import { files } from "./files.mjs";
import { isTest } from "./policy.mjs";

const tests = files.filter(isTest);
const behavior = tests.filter(f => f !== "test/purity.test.ts");
export function contracts(targets = tests, cwd = ".", flags = []) {
  if (!targets.length) throw Error("No contract tests");
  execFileSync("bun", ["test", ...flags, ...targets], {cwd, stdio: "inherit"});
}

function inCopy(check) {
  mkdirSync(".quality-output", {recursive:true});
  const dir = mkdtempSync(resolve(".quality-output/trial-"));
  try {
    for (const name of ["src", "test", "examples", "package.json", "tsconfig.json"]) {
      cpSync(name, dir + "/" + name, {recursive:true});
    }
    return check(dir);
  } finally {
    rmSync(dir, {recursive:true, force:true});
  }
}

// Keep the build isolated. Resolve test imports against only the emitted JS.
export function checkBuild(replay) {
  if (!trackedBuild && !replay) return;
  inCopy(dir => {
    execFileSync(process.execPath, [resolve("node_modules/typescript/bin/tsc"), "-p", "tsconfig.json"],
      {cwd:dir, stdio:"inherit"});
    const fresh = dir + "/dist";
    if (trackedBuild) {
      const list = root => readdirSync(root, {recursive:true,withFileTypes:true})
        .filter(entry => entry.isFile()).map(entry => entry.parentPath.slice(root.length) + "/" + entry.name).sort();
      const expected = list(fresh);
      if (!expected.length || JSON.stringify(expected) !== JSON.stringify(list(resolve("dist")))) {
        throw Error("Distribution file set changed. Run npm run build");
      }
      for (const file of expected) {
        if (!readFileSync(fresh + file).equals(readFileSync("dist" + file))) {
          throw Error("Stale dist" + file + ". Run npm run build");
        }
      }
      console.log("Verified", expected.length, "built files");
    }
    if (replay) {
      rmSync(dir + "/src", {recursive:true});
      cpSync(fresh, dir + "/src", {recursive:true});
      console.log("Running behavior contracts on compiled JavaScript");
      contracts(behavior, dir);
    }
  });
}

export function checkMutations() {
  for (const [file, before, after, test, title] of mutations) {
    inCopy(dir => {
      const source = readFileSync(file, "utf8").replaceAll("\r\n","\n");
      if (source.split(before).length !== 2) throw Error("Review changed mutation target " + file);
      writeFileSync(dir + "/" + file, source.replace(before, () => after));
      const p = spawnSync("bun", ["test", test, "-t", title.replaceAll("(", "\\(").replaceAll(")", "\\)")], {cwd:dir, encoding:"utf8", env:{...process.env, NO_COLOR:"1"}});
      const output = p.stdout + p.stderr;
      const failed = output.split("\n").filter(line => line.includes("(fail)"));
      if (p.status !== 1 || failed.length !== 1 || !failed[0].includes(title) || !output.includes("expect(")) {
        throw Error("Mutation survived or failed for another reason: " + file + "\n" + output);
      }
      console.log("Detected mutation in " + file + " via " + title);
    });
  }
}
export function branchCoverage(runtime) {
  return inCopy(dir => {
    const instrument = createInstrumenter({parserPlugins:["typescript","importAttributes"],
      esModules:true, compact:false, coverageVariable:"__packageCoverage", ignoreClassMethods:[]});
    const counts = {};
    for (const file of runtime) {
      const path = dir + "/" + file;
      const transformed = instrument.instrumentSync(readFileSync(path,"utf8"), file);
      writeFileSync(path, transformed);
      counts[file] = instrument.lastFileCoverage();
    }
    writeFileSync(dir + "/save.mjs", `
      import { writeFileSync } from "node:fs";
      import { afterAll } from "bun:test";
      afterAll(() => writeFileSync("counts.json", JSON.stringify(globalThis.__packageCoverage)));
    `);
    contracts(behavior, dir, ["--preload", "./save.mjs"]);
    const executed = JSON.parse(readFileSync(dir + "/counts.json","utf8"));
    if (!Object.keys(executed).some(f => f.startsWith("src/core/"))) throw Error("Missing instrumented modules");
    return Object.fromEntries(runtime.map(file => {
      const data = executed[file] ?? counts[file];
      const branches = Object.entries(data.branchMap).flatMap(([key, info]) =>
        info.locations.map((loc, arm) => ({line:loc.start.line ?? info.line, kind:info.type, arm, hits:data.b[key][arm]})));
      return [file, {loaded:Boolean(executed[file]), total:branches.length,
        hit:branches.filter(b => b.hits > 0).length, branches}];
    }));
  });
}
