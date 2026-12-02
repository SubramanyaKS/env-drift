import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { auditWorkspaces, discoverWorkspaces } from "../src/workspaces.js";

describe("workspaces", () => {
  let tempDir: string;

  beforeEach(() => {
    tempDir = mkdtempSync(join(tmpdir(), "env-drift-ws-"));
  });

  afterEach(() => {
    rmSync(tempDir, { recursive: true, force: true });
  });

  it("discovers and audits workspaces from package.json", () => {
    writeFileSync(
      join(tempDir, "package.json"),
      JSON.stringify({
        name: "monorepo",
        workspaces: ["apps/*", "!apps/ignored"],
      })
    );

    mkdirSync(join(tempDir, "apps", "web", "src"), { recursive: true });
    writeFileSync(join(tempDir, "apps", "web", "package.json"), JSON.stringify({ name: "@repo/web" }));
    writeFileSync(join(tempDir, "apps", "web", "src", "index.ts"), "export const a = process.env.WEB_URL;\n");
    writeFileSync(join(tempDir, "apps", "web", ".env.example"), "WEB_URL=\n");

    mkdirSync(join(tempDir, "apps", "api", "src"), { recursive: true });
    writeFileSync(join(tempDir, "apps", "api", "package.json"), JSON.stringify({ name: "@repo/api" }));
    writeFileSync(join(tempDir, "apps", "api", "src", "index.ts"), "export const b = process.env.API_SECRET;\n");
    writeFileSync(join(tempDir, "apps", "api", ".env.example"), "");

    mkdirSync(join(tempDir, "apps", "ignored", "src"), { recursive: true });

    const discovered = discoverWorkspaces(tempDir);
    expect(discovered.map((w) => w.name)).toEqual(["@repo/api", "@repo/web"]);

    const audit = auditWorkspaces(tempDir);
    expect(audit.workspaces).toHaveLength(2);
    const apiWs = audit.workspaces.find((w) => w.name === "@repo/api");
    const webWs = audit.workspaces.find((w) => w.name === "@repo/web");
    expect(apiWs?.result.missingInExample).toEqual(["API_SECRET"]);
    expect(webWs?.result.missingInExample).toEqual([]);
  });

  it("discovers workspaces from pnpm-workspace.yaml", () => {
    writeFileSync(
      join(tempDir, "pnpm-workspace.yaml"),
      `packages:\n  - "packages/*"\n`
    );
    mkdirSync(join(tempDir, "packages", "core"), { recursive: true });
    writeFileSync(join(tempDir, "packages", "core", "package.json"), JSON.stringify({ name: "@repo/core" }));

    const discovered = discoverWorkspaces(tempDir);
    expect(discovered.map((w) => w.name)).toEqual(["@repo/core"]);
  });
});
