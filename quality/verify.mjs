import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { roots } from "./project.mjs";
import { classify, forbiddenEdges, production, guarded, difference, packageRoots } from "./policy.mjs";

test("the source inventory covers every package condition and executable", () => {
  const pkg = JSON.parse(readFileSync("package.json","utf8"));
  assert.deepEqual(packageRoots(pkg), [...roots].sort());
  assert.deepEqual(packageRoots({exports:{".":{browser:"./dist/browser.js", default:"./dist/index.js"}},
    bin:{demo:"examples/demo/server.mjs"}}), ["examples/demo/server.mjs","src/browser.ts","src/index.ts"]);
});

test("paying off one issue never hides a new one with the same count", () => {
  const debt = { production: [["src/a.ts","exports","one"]] };
  const report = [{ file:"src/a.ts", exports:[{name:"two",line:4}] }];
  assert.deepEqual(classify("production", report, debt), {
    added:[["src/a.ts","exports","two"]], removed:debt.production,
  });
  assert.deepEqual(classify("production", [{file:"src/a.ts",exports:[{name:"one",line:50}]}], debt),
    {added:[],removed:[]});
});

test("moved helpers and new entry points keep their boundaries", () => {
  assert.equal(production("other/place/part.mts"), true);
  assert.deepEqual(difference(["one.ts","two.ts"], ["one.ts","three.ts"]), ["two.ts"]);
  for (const to of ["src/x.test.ts","quality/files.mjs","test/mock.ts","examples/try.mjs"]) {
    const bad = { from: "src/part.ts", to };
    assert.deepEqual(forbiddenEdges([bad, { from: to, to: bad.from }]), [bad]);
    assert.ok(guarded(to));
  }
  const bad = { from:"src/core/new/part.ts", to:"src/ports.ts" };
  assert.deepEqual(forbiddenEdges([bad, {from:bad.to,to:bad.from}]), [bad]);
  for (const file of ["package-lock.json","tsconfig.json",".github/workflows/test.yml","quality/hooks/pre-push"]) {
    assert.ok(guarded(file));
  }
});
