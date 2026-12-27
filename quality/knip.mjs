import { files } from "./files.mjs";
import { roots, fixtures } from "./project.mjs";
import { isTest, production, tools } from "./policy.mjs";
export default {
  entry: [...roots.map(f => f + "!"), ...fixtures, ...files.filter(isTest), ...tools],
  project: files.map(f => production(f) ? f + "!" : f),
};
