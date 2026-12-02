import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { auditEnv } from "./analyzer.js";
import { loadConfig } from "./config.js";
import type { AuditOptions, WorkspaceAuditItem, WorkspaceAuditResult } from "./types.js";

function readWorkspacePatterns(rootDir: string): string[] {
  // 1. Check root package.json "workspaces"
  const pkgPath = resolve(rootDir, "package.json");
  if (existsSync(pkgPath)) {
    try {
      const parsed = JSON.parse(readFileSync(pkgPath, "utf-8")) as {
        workspaces?: string[] | { packages?: string[] };
      };
      if (Array.isArray(parsed.workspaces)) {
        return parsed.workspaces.filter((p): p is string => typeof p === "string");
      }
      if (
        parsed.workspaces &&
        typeof parsed.workspaces === "object" &&
        Array.isArray(parsed.workspaces.packages)
      ) {
        return parsed.workspaces.packages.filter((p): p is string => typeof p === "string");
      }
    } catch {
      // Ignore invalid package.json
    }
  }

  // 2. Check pnpm-workspace.yaml
  const pnpmPath = resolve(rootDir, "pnpm-workspace.yaml");
  if (existsSync(pnpmPath)) {
    const content = readFileSync(pnpmPath, "utf-8");
    const patterns: string[] = [];
    let inPackages = false;

    for (const rawLine of content.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line || line.startsWith("#")) continue;
      if (/^packages\s*:/.test(line)) {
        inPackages = true;
        continue;
      }
      if (inPackages) {
        if (line.startsWith("-")) {
          const item = line.slice(1).trim().replace(/^["']|["']$/g, "");
          if (item) patterns.push(item);
        } else if (/^[A-Za-z0-9_-]+\s*:/.test(line)) {
          inPackages = false;
        }
      }
    }

    if (patterns.length > 0) return patterns;
  }

  return [];
}

function expandPattern(rootDir: string, pattern: string): string[] {
  const cleaned = pattern.replace(/\\/g, "/").replace(/\/+$/, "");
  const segments = cleaned.split("/").filter(Boolean);
  let currentDirs = [rootDir];

  for (const seg of segments) {
    const nextDirs: string[] = [];
    if (seg === "*" || seg === "**") {
      for (const dir of currentDirs) {
        if (!existsSync(dir)) continue;
        for (const entry of readdirSync(dir, { withFileTypes: true })) {
          if (entry.isDirectory() && !entry.name.startsWith(".") && entry.name !== "node_modules") {
            nextDirs.push(join(dir, entry.name));
          }
        }
      }
    } else if (seg.includes("*")) {
      const regex = new RegExp(
        "^" + seg.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*") + "$"
      );
      for (const dir of currentDirs) {
        if (!existsSync(dir)) continue;
        for (const entry of readdirSync(dir, { withFileTypes: true })) {
          if (entry.isDirectory() && regex.test(entry.name)) {
            nextDirs.push(join(dir, entry.name));
          }
        }
      }
    } else {
      for (const dir of currentDirs) {
        const candidate = join(dir, seg);
        if (existsSync(candidate) && statSync(candidate).isDirectory()) {
          nextDirs.push(candidate);
        }
      }
    }
    currentDirs = nextDirs;
  }

  return currentDirs;
}

/**
 * Discovers workspace package directories from `package.json` (`workspaces`)
 * or `pnpm-workspace.yaml`.
 */
export function discoverWorkspaces(
  rootDir: string
): Array<{ name: string; path: string }> {
  const resolvedRoot = resolve(rootDir);
  const patterns = readWorkspacePatterns(resolvedRoot);
  if (patterns.length === 0) return [];

  const included = new Set<string>();
  const excluded = new Set<string>();

  for (const pattern of patterns) {
    if (pattern.startsWith("!")) {
      for (const dir of expandPattern(resolvedRoot, pattern.slice(1))) {
        excluded.add(resolve(dir));
      }
    } else {
      for (const dir of expandPattern(resolvedRoot, pattern)) {
        included.add(resolve(dir));
      }
    }
  }

  const results: Array<{ name: string; path: string }> = [];
  for (const dir of included) {
    if (excluded.has(dir)) continue;
    const relPath = relative(resolvedRoot, dir).replace(/\\/g, "/");
    let name = relPath;

    const pkgPath = join(dir, "package.json");
    if (existsSync(pkgPath)) {
      try {
        const pkg = JSON.parse(readFileSync(pkgPath, "utf-8")) as { name?: string };
        if (typeof pkg.name === "string" && pkg.name.trim()) {
          name = pkg.name.trim();
        }
      } catch {
        // Fall back to relative path
      }
    }

    results.push({ name, path: dir });
  }

  results.sort((a, b) => a.path.localeCompare(b.path));
  return results;
}

/**
 * Audits every discovered workspace package in a monorepo.
 */
export function auditWorkspaces(
  rootDir: string,
  options: Omit<AuditOptions, "rootDir"> = {}
): WorkspaceAuditResult {
  const resolvedRoot = resolve(rootDir);
  const discovered = discoverWorkspaces(resolvedRoot);
  const workspaces: WorkspaceAuditItem[] = [];

  for (const ws of discovered) {
    const wsConfig = loadConfig(ws.path);
    const mergedIgnore = [
      ...(options.ignore ?? []),
      ...(wsConfig.ignore ?? []),
    ];
    const mergedIgnoreDirs = [
      ...(options.ignoreDirs ?? []),
      ...(wsConfig.ignoreDirs ?? []),
    ];
    const mergedPrefixes = [
      ...(options.publicPrefixes ?? []),
      ...(wsConfig.publicPrefixes ?? []),
    ];
    const mergedKeywords = [
      ...(options.sensitiveKeywords ?? []),
      ...(wsConfig.sensitiveKeywords ?? []),
    ];

    const result = auditEnv({
      rootDir: ws.path,
      envFile: options.envFile ?? wsConfig.envFile,
      exampleFile: options.exampleFile ?? wsConfig.exampleFile,
      ignore: mergedIgnore.length > 0 ? mergedIgnore : undefined,
      ignoreDirs: mergedIgnoreDirs.length > 0 ? mergedIgnoreDirs : undefined,
      publicPrefixes: mergedPrefixes.length > 0 ? mergedPrefixes : undefined,
      sensitiveKeywords: mergedKeywords.length > 0 ? mergedKeywords : undefined,
    });

    workspaces.push({
      name: ws.name,
      path: ws.path,
      result,
    });
  }

  return {
    rootDir: resolvedRoot,
    workspaces,
  };
}
