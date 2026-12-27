import { execFileSync } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { mutations, trackedBuild } from "./project.mjs";
import { files } from "./files.mjs";
import { graph } from "./graph.mjs";
import { guarded, isSource, isTest } from "./policy.mjs";
import { assertScope, scan, lint, types } from "./scan.mjs";
import { contracts, checkMutations, branchCoverage, checkBuild } from "./contracts.mjs";

const mode = process.argv[2] ?? "--check";
if (!["--staged", "--check", "--ci", "--review"].includes(mode)) throw Error("Unknown mode");
const git = (...args) => execFileSync("git", args, {encoding:"utf8"}).trimEnd();
const report = ".quality-output/review.json";
const audit = mode === "--review" || mode === "--ci";
function clean() {
  if (git("status","--porcelain","--untracked-files=all")) throw Error("Review needs a clean checkout");
  return git("rev-parse","HEAD");
}
if (audit) rmSync(report, {force:true});
const commit = audit ? clean() : null;
const changes = process.argv.slice(3);
let base;
if (audit) {
  base = process.env.REVIEW_BASE;
  if (base && !/^[0-9a-f]{40}$/.test(base)) throw Error("Expected REVIEW_BASE commit SHA");
  if (!base || /^0+$/.test(base)) base = execFileSync("git",
    ["hash-object","-t","tree","--stdin"], {input:"",encoding:"utf8"}).trim();
  changes.push(...git("diff","--name-only","--no-renames","-z",base,commit).split("\0").filter(Boolean));
}
const policyChanges = changes.filter(guarded);
if (policyChanges.length) console.warn("Review gate/config/test changes:", JSON.stringify(policyChanges));
const staged = mode === "--staged";
const selected = staged && !policyChanges.length ? files.filter(f => changes.includes(f)) : files;
await lint(selected);
const dependencies = graph(files);
console.log(selected.length, "linted,", dependencies.runtime.length, "production files,", dependencies.edges.length, "imports");
if (staged) {
  contracts(["test/purity.test.ts", "test/core.test.ts"]);
} else {
  types(files);
  execFileSync(process.execPath, ["--test", "quality/verify.mjs"], {stdio:"inherit"});
  const all = scan(files, "all");
  const production = scan(files, "production");
  contracts();
  checkBuild(audit);
  if (audit) {
    checkMutations();
    const coverage = branchCoverage(dependencies.runtime);
    const risks = Object.entries(coverage).map(([file, info]) =>
      ({file, loaded:info.loaded, uncovered:info.total - info.hit})).sort((a,b) => b.uncovered - a.uncovered);
    const tree = git("ls-tree","-r","-z",commit).split("\0").filter(Boolean);
    const tracked = tree.map(row => row.slice(row.indexOf("\t") + 1))
      .filter(path => !path.startsWith("dist/") && isSource(path));
    assertScope("Git inventory", tracked, files);
    if (clean() !== commit) throw Error("Revision changed during review");
    mkdirSync(".quality-output", {recursive:true});
    writeFileSync(report, JSON.stringify({commit, base, tree, policyChanges,
      tools:{node:process.version,bun:execFileSync("bun",["--version"],{encoding:"utf8"}).trim()},
      checks: {contracts: files.filter(isTest), compiledReplay: true, trackedBuild,
        mutations: mutations.map(([file,,,test,title]) => ({file,test,title}))},
      all, production, dependencies, coverage, risks}, null, 2) + "\n");
    const totals = Object.values(coverage);
    console.log("Instrumented branches:", totals.reduce((n,r) => n+r.hit,0), "/", totals.reduce((n,r) => n+r.total,0));
    console.log("Review packet:",report,commit);
  }
}
