import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { diffEnvFiles, hasDiffIssues } from "../src/diff.js";

describe("diffEnvFiles", () => {
  let tempDir: string;

  beforeEach(() => {
    tempDir = mkdtempSync(join(tmpdir(), "env-drift-diff-"));
  });

  afterEach(() => {
    rmSync(tempDir, { recursive: true, force: true });
  });

  it("detects keys only in A, only in B, shared, and empty values without exposing secrets", () => {
    writeFileSync(
      join(tempDir, ".env.staging"),
      `DATABASE_URL=postgres://staging
STAGING_ONLY=1
EMPTY_IN_STAGING=
`
    );
    writeFileSync(
      join(tempDir, ".env.production"),
      `DATABASE_URL=postgres://prod-secret
PROD_ONLY=2
EMPTY_IN_STAGING=filled
`
    );

    const diff = diffEnvFiles(".env.staging", ".env.production", { rootDir: tempDir });
    expect(diff.fileAExists).toBe(true);
    expect(diff.fileBExists).toBe(true);
    expect(diff.onlyInA).toEqual(["STAGING_ONLY"]);
    expect(diff.onlyInB).toEqual(["PROD_ONLY"]);
    expect(diff.inBoth).toEqual(["DATABASE_URL", "EMPTY_IN_STAGING"]);
    expect(diff.emptyInA).toEqual(["EMPTY_IN_STAGING"]);
    expect(diff.emptyInB).toEqual([]);
    expect(hasDiffIssues(diff)).toBe(true);
  });

  it("passes when keys match and only fails on empty values in strict mode", () => {
    writeFileSync(join(tempDir, ".env.a"), "API_URL=https://a.com\nOPT=\n");
    writeFileSync(join(tempDir, ".env.b"), "API_URL=https://b.com\nOPT=ok\n");

    const diff = diffEnvFiles(".env.a", ".env.b", { rootDir: tempDir });
    expect(hasDiffIssues(diff)).toBe(false);
    expect(hasDiffIssues(diff, { strict: true })).toBe(true);
  });

  it("flags missing files as blocking issues", () => {
    writeFileSync(join(tempDir, ".env.a"), "API_URL=https://a.com\n");
    const diff = diffEnvFiles(".env.a", ".env.missing", { rootDir: tempDir });
    expect(diff.fileBExists).toBe(false);
    expect(hasDiffIssues(diff)).toBe(true);
  });
});
