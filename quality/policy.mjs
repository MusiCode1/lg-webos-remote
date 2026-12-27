export const isSource = file => /\.[cm]?[jt]sx?$/.test(file);
export const isTest = file => /\.(test|spec)\.[cm]?[jt]sx?$/.test(file);
const tooling = file => file.startsWith("quality/") || file === "eslint.config.mjs";
export const production = file => !tooling(file) && !isTest(file) && !file.startsWith("test/")
  && (!file.startsWith("examples/") || file.startsWith("examples/demo/"));
export const guarded = file => !production(file) || file.startsWith(".github/")
  || /^(package(-lock)?\.json|tsconfig.*\.json|\.gitignore)$/.test(file);

// Translate each published condition and binary back to the maintained source.
export function packageRoots(manifest) {
  const sources = new Set();
  function visit(value) {
    if (typeof value !== "string") {
      for (const nested of Object.values(value)) visit(nested);
      return;
    }
    const source = value.replace(/^\.\//, "").replace(/^dist\/(.+)\.js$/, "src/$1.ts")
      .replace(/^dist\/(.+)\.d\.ts$/, "src/$1.ts");
    if (!production(source) || !isSource(source)) throw Error("Unexpected entry " + value);
    sources.add(source);
  }
  visit(manifest.exports);
  visit(manifest.bin);
  return [...sources].sort();
}

export const tools = ["eslint.config.mjs", "quality/check.mjs", "quality/knip.mjs",
  "quality/install.mjs", "quality/hook.mjs", "quality/verify.mjs"];

export function difference(expected, actual) {
  const found = new Set(actual);
  return expected.filter(file => !found.has(file)).sort();
}

// A moved line is the same debt. A different symbol, file, mode or issue kind is not.
export function classify(mode, issues, baseline) {
  const current = issues.flatMap(({file, ...groups}) =>
    Object.entries(groups).flatMap(([kind, items]) =>
      items.map(item => JSON.stringify([file, kind, Array.isArray(item) ? item.map(i => i.name).sort() : item.name]))));
  const known = baseline[mode].map(row => JSON.stringify(row));
  return { added: difference(current, known).map(key => JSON.parse(key)),
    removed: difference(known, current).map(key => JSON.parse(key)) };
}

export function forbiddenEdges(edges) {
  return edges.filter(({from, to}) => production(from) && (!production(to) || (from.startsWith("src/core/") && !to.startsWith("src/core/"))));
}
