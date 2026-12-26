import { existsSync, lstatSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, posix, relative } from 'node:path';
import ts from 'typescript';

// Enumerate the whole tree, including unused helpers. Fail closed on new file
// formats and links instead of silently dropping them from the check.
export function readCore(root: string) {
  const sources = new Map<string, string>();
  function visit(path: string) {
    const disk = join(root, path);
    if (!path && !existsSync(disk)) throw new Error('[core-coverage] core/index.ts is missing');
    const info = lstatSync(disk);
    if (info.isDirectory()) {
      for (const name of readdirSync(disk)) visit(posix.join(path, name));
    } else if (info.isFile() && path.endsWith('.ts') && !path.endsWith('.d.ts')) {
      sources.set(path, readFileSync(disk, 'utf8'));
    } else {
      throw new Error('[core-coverage] core/' + path + ' is not a TypeScript source');
    }
  }
  visit('');
  return sources;
}

const ambient = new Set([
  'process', 'globalThis', 'global', 'window', 'document', 'WebSocket', 'fetch', 'Date',
  'performance', 'crypto', 'setTimeout', 'setInterval', 'queueMicrotask', 'setImmediate',
  'requestAnimationFrame', 'console', 'Bun', 'Deno', 'require', 'eval', 'Function',
  'XMLHttpRequest', 'navigator', 'localStorage', 'sessionStorage', 'Worker'
]);

// The package compiles .ts to .js using NodeNext. Only static relative
// references to files in the inventory are acceptable.
function localSource(sources: Map<string, string>, from: string, specifier: string) {
  if (!/^\.{1,2}\/[\w./-]+\.js$/.test(specifier)) return;
  const target = posix.join(posix.dirname(from), specifier.slice(0, -3) + '.ts');
  if (sources.has(target)) return target;
}

// Use the standard library for symbol resolution (including aliases of Math).
// Each app module is inspected separately, including re-exports and unused files.
export function checkCore(sources: Map<string, string>) {
  if (!sources.has('index.ts')) throw new Error('[core-coverage] core/index.ts is missing');
  const options = { lib: ['lib.es5.d.ts'], types: [], target: ts.ScriptTarget.ESNext };
  const host = ts.createCompilerHost(options);
  const standardFile = host.getSourceFile;
  const library = dirname(ts.getDefaultLibFilePath(options));
  host.getSourceFile = (name, ...args) => {
    const text = sources.get(name);
    if (text === undefined) return dirname(name) === library ? standardFile(name, ...args) : undefined;
    const source = ts.createSourceFile(name, text, options.target, true);
    if (source.hasNoDefaultLib || source.referencedFiles.length ||
        source.typeReferenceDirectives.length || source.libReferenceDirectives.length) {
      throw new Error('[core-coverage] core/' + name + ' contains a compiler reference');
    }
    return source;
  };
  host.resolveModuleNames = (names, from) => names.map((specifier) => {
    const target = localSource(sources, relative(host.getCurrentDirectory(), from).split('\\').join('/'), specifier);
    return target ? { resolvedFileName: target, extension: ts.Extension.Ts } : undefined;
  });
  const program = ts.createProgram([...sources.keys()], options, host);
  const checker = program.getTypeChecker();
  const builtin = (symbol?: ts.Symbol) => symbol?.declarations?.some(
    (declaration) => program.isSourceFileDefaultLibrary(declaration.getSourceFile())
  );
  function isMath(value: ts.Expression) {
    const symbol = checker.getTypeAtLocation(value).getSymbol();
    return symbol?.name === 'Math' && builtin(symbol);
  }
  for (const name of sources.keys()) {
    const source = program.getSourceFile(name);
    if (!source) throw new Error('[core-coverage] core/' + name + ' was not parsed');
    if (program.getSyntacticDiagnostics(source).length) throw new Error('[core-parse] core/' + name);
    const fail = (rule: string, node: ts.Node) => {
      const line = source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1;
      throw new Error('[core-' + rule + '] core/' + name + ':' + line + ' ' + node.getText(source));
    };
    function visit(node: ts.Node) {
      if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
        const path = node.moduleSpecifier;
        if (path && (!ts.isStringLiteral(path) || !localSource(sources, name, path.text))) fail('import', path);
      }
      if (ts.isImportEqualsDeclaration(node) || ts.isImportTypeNode(node) ||
          node.kind === ts.SyntaxKind.ImportKeyword) fail('import', node);
      if (ts.isTypeReferenceNode(node) || ts.isTypeQueryNode(node)) return;
      if (ts.isMetaProperty(node) && node.keywordToken === ts.SyntaxKind.ImportKeyword) fail('ambient', node);
      if (ts.isPropertyAccessExpression(node) && node.name.text === 'random' && isMath(node.expression)) {
        fail('ambient', node);
      }
      if (ts.isElementAccessExpression(node) && isMath(node.expression)) {
        const key = node.argumentExpression;
        if (!ts.isStringLiteralLike(key) || key.text === 'random') fail('ambient', node);
      }
      if (ts.isVariableDeclaration(node) && node.initializer && ts.isObjectBindingPattern(node.name) && isMath(node.initializer)) {
        for (const binding of node.name.elements) {
          const key = binding.propertyName ?? binding.name;
          const random = (ts.isIdentifier(key) || ts.isStringLiteral(key)) && key.text === 'random';
          if (binding.dotDotDotToken || ts.isComputedPropertyName(key) || random) {
            fail('ambient', binding);
          }
        }
      }
      if (ts.isIdentifier(node) && ambient.has(node.text)) {
        const parent = node.parent;
        if ((ts.isPropertyAccessExpression(parent) && parent.name === node) ||
            (ts.isPropertyAssignment(parent) && parent.name === node) ||
            (ts.isBindingElement(parent) && parent.propertyName === node) ||
            ts.isPropertySignature(parent) || ts.isMethodSignature(parent)) return;
        const symbol = ts.isShorthandPropertyAssignment(parent)
          ? checker.getShorthandAssignmentValueSymbol(parent) : checker.getSymbolAtLocation(node);
        if (!symbol?.valueDeclaration || builtin(symbol)) fail('ambient', node);
      }
      ts.forEachChild(node, visit);
    }
    visit(source);
  }
}
