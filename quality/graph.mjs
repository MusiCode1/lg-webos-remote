import { readFileSync } from "node:fs";
import { relative, resolve } from "node:path";
import ts from "typescript";
import { forbiddenEdges, isSource, production } from "./policy.mjs";

function references(source) {
  const result = [];
  function visit(node) {
    let literal;
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) literal = node.moduleSpecifier;
    if (ts.isCallExpression(node) && (node.expression.kind === ts.SyntaxKind.ImportKeyword
        || (ts.isIdentifier(node.expression) && node.expression.text === "require"))) {
      literal = node.arguments[0];
    }
    if (literal) result.push(ts.isStringLiteralLike(literal) ? literal.text : null);
    ts.forEachChild(node, visit);
  }
  visit(source);
  return result;
}

// Inspect emitted JavaScript so an erased type import is not counted as an effect.
export function graph(files) {
  const options = { module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler,
    target: ts.ScriptTarget.ESNext, resolveJsonModule: true, allowJs: true, jsx: ts.JsxEmit.Preserve };
  const edges = [], dynamic = [];
  for (const from of files) {
    if (from.endsWith(".d.ts")) continue;
    const { outputText } = ts.transpileModule(readFileSync(from, "utf8"), { fileName: from, compilerOptions: options });
    const source = ts.createSourceFile(from, outputText, options.target, true, ts.ScriptKind.JS);
    for (const specifier of new Set(references(source))) {
      if (!specifier) {
        dynamic.push(from);
        continue;
      }
      let to = specifier;
      if (specifier.startsWith(".")) {
        const { resolvedModule } = ts.resolveModuleName(specifier, resolve(from), options, ts.sys);
        if (!resolvedModule) throw Error("Unresolved " + from + " -> " + specifier);
        to = relative(".", resolvedModule.resolvedFileName).replaceAll("\\", "/");
        if (to.startsWith("../") || (isSource(to) && !files.includes(to))) throw Error("Outside inventory: " + to);
      }
      edges.push({from, to});
    }
  }
  const forbidden = forbiddenEdges(edges);
  if (forbidden.length || dynamic.some(production)) {
    throw Error("Runtime boundary: " + JSON.stringify({forbidden, dynamic}));
  }
  return {edges, dynamic, runtime: files.filter(production)};
}
