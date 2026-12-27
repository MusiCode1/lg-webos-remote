import { readdirSync } from "node:fs";
import { isSource } from "./policy.mjs";

function walk(dir = "") {
  return readdirSync(dir || ".", { withFileTypes: true }).flatMap(entry => {
    const file = dir + entry.name;
    if (["node_modules", ".quality-output", ".git", "dist"].includes(file)) return [];
    if (entry.isSymbolicLink()) throw new Error("Unclassified symlink " + file);
    return entry.isDirectory() ? walk(file + "/") : [file];
  });
}
export const files = walk().filter(isSource).sort();
