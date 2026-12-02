import { resolve } from "node:path";
import { BUILTIN_ENV_VARS } from "./analyzer.js";
import { parseEnvFile } from "./envParser.js";
import type { EnvDiffResult } from "./types.js";

/**
 * Compares keys across two `.env` files (e.g. `.env.staging` vs `.env.production`)
 * without ever exposing secret values.
 */
export function diffEnvFiles(
  fileA: string,
  fileB: string,
  options: { rootDir?: string; ignore?: string[] } = {}
): EnvDiffResult {
  const rootDir = resolve(options.rootDir ?? process.cwd());
  const ignoreSet = new Set([...BUILTIN_ENV_VARS, ...(options.ignore ?? [])]);

  const parsedA = parseEnvFile(resolve(rootDir, fileA));
  const parsedB = parseEnvFile(resolve(rootDir, fileB));

  const keysA = parsedA.keys.filter((k) => !ignoreSet.has(k));
  const keysB = parsedB.keys.filter((k) => !ignoreSet.has(k));
  const setA = new Set(keysA);
  const setB = new Set(keysB);

  const onlyInA = keysA.filter((k) => !setB.has(k)).sort();
  const onlyInB = keysB.filter((k) => !setA.has(k)).sort();
  const inBoth = keysA.filter((k) => setB.has(k)).sort();

  const emptyInA = keysA
    .filter((k) => (parsedA.values[k] ?? "").trim() === "")
    .sort();
  const emptyInB = keysB
    .filter((k) => (parsedB.values[k] ?? "").trim() === "")
    .sort();

  return {
    fileA,
    fileB,
    fileAExists: parsedA.exists,
    fileBExists: parsedB.exists,
    onlyInA,
    onlyInB,
    inBoth,
    emptyInA,
    emptyInB,
  };
}

/**
 * Returns true if the diff found blocking drift between the two env files.
 */
export function hasDiffIssues(
  diff: EnvDiffResult,
  options: { strict?: boolean } = {}
): boolean {
  if (!diff.fileAExists || !diff.fileBExists) return true;
  if (diff.onlyInA.length > 0 || diff.onlyInB.length > 0) return true;
  if (options.strict && (diff.emptyInA.length > 0 || diff.emptyInB.length > 0)) {
    return true;
  }
  return false;
}
