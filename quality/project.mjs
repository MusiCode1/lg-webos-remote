export const roots = ["src/index.ts", "src/browser/index.ts", "src/bun.ts", "src/core/index.ts", "examples/demo/server.mjs"];
export const fixtures = ["test/package-client.mjs", "test/package-smoke.mjs"];
export const trackedBuild = false;
export const mutations = [
  ["src/core/index.ts", "status.volume >= 0", "status.volume > 0",
    "test/core.test.ts", "reads legacy and nested volume reports"],
  ["src/connect.ts", "this.#ensureOpen();\n    const cancel = this.ports.clock.after(this.requestTimeout",
    "const cancel = this.ports.clock.after(this.requestTimeout",
    "test/connection.test.ts", "call stops if the connection ends during payload encoding (abort)"],
  ["src/connect.ts", "if (this.#pointer === opening) this.#pointer = undefined;", "this.#pointer = undefined;",
    "test/pointer-lifetime.test.ts", "a late close of pointer A cannot clear its replacement B"],
  ["examples/demo/index.html", "if (generation !== appsGeneration) return;", "",
    "test/demo-apps.test.ts", "app list follows the new TV (disconnect=false, old error=false)"],
];
