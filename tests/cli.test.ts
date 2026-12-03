import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { runCli } from "../src/cli.js";

describe("CLI end-to-end", () => {
  let tempDir: string;
  let logSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    tempDir = mkdtempSync(join(tmpdir(), "env-drift-cli-"));
    mkdirSync(join(tempDir, "src"), { recursive: true });
    logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
  });

  afterEach(() => {
    logSpy.mockRestore();
    rmSync(tempDir, { recursive: true, force: true });
  });

  it("exits 0 when everything is in sync", () => {
    writeFileSync(join(tempDir, "src", "index.ts"), "export const url = process.env.API_URL;\n");
    writeFileSync(join(tempDir, ".env"), "API_URL=https://api.example.com\n");
    writeFileSync(join(tempDir, ".env.example"), "API_URL=\n");

    const code = runCli(["--dir", tempDir, "--ci"]);
    expect(code).toBe(0);
  });

  it("exits 1 in --ci mode when env vars are missing", () => {
    writeFileSync(join(tempDir, "src", "index.ts"), "export const k = process.env.MISSING_KEY;\n");
    writeFileSync(join(tempDir, ".env"), "");
    writeFileSync(join(tempDir, ".env.example"), "");

    const code = runCli(["--dir", tempDir, "--ci"]);
    expect(code).toBe(1);
  });

  it("outputs valid JSON with --json", () => {
    writeFileSync(join(tempDir, "src", "index.ts"), "export const k = process.env.STRIPE_KEY;\n");
    writeFileSync(join(tempDir, ".env"), "");

    const code = runCli(["--dir", tempDir, "--json"]);
    expect(code).toBe(0);

    const output = logSpy.mock.calls.map((c: unknown[]) => c[0]).join("\n");
    const parsed = JSON.parse(output);
    expect(parsed.missingInEnv).toEqual(["STRIPE_KEY"]);
  });

  it("updates .env.example with --sync and generates env.d.ts with --types", () => {
    writeFileSync(join(tempDir, "src", "index.ts"), "export const k = process.env.DATABASE_URL;\n");
    writeFileSync(join(tempDir, ".env"), "DATABASE_URL=postgres://secret\n");

    const code = runCli(["--dir", tempDir, "--sync", "--types"]);
    expect(code).toBe(0);

    const examplePath = join(tempDir, ".env.example");
    const typesPath = join(tempDir, "env.d.ts");

    expect(existsSync(examplePath)).toBe(true);
    expect(readFileSync(examplePath, "utf-8")).toBe("DATABASE_URL=\n");
    expect(existsSync(typesPath)).toBe(true);
    expect(readFileSync(typesPath, "utf-8")).toContain("DATABASE_URL: string;");
  });

  it("exits 0 in --ci mode when .env is absent (gitignored) and .env.example is in sync", () => {
    writeFileSync(join(tempDir, "src", "index.ts"), "export const url = process.env.API_URL;\n");
    writeFileSync(join(tempDir, ".env.example"), "API_URL=\n");

    const code = runCli(["--dir", tempDir, "--ci"]);
    expect(code).toBe(0);

    const output = logSpy.mock.calls.map((c: unknown[]) => String(c[0])).join("\n");
    expect(output).toContain("No environment drift detected");
  });

  it("still exits 1 in --ci mode when .env is absent but .env.example is missing keys", () => {
    writeFileSync(join(tempDir, "src", "index.ts"), "export const url = process.env.API_URL;\n");
    writeFileSync(join(tempDir, ".env.example"), "");

    const code = runCli(["--dir", tempDir, "--ci"]);
    expect(code).toBe(1);
  });

  it("clears synced keys from the report and passes --ci after --sync", () => {
    writeFileSync(join(tempDir, "src", "index.ts"), "export const k = process.env.DATABASE_URL;\n");
    writeFileSync(join(tempDir, ".env"), "DATABASE_URL=postgres://secret\n");

    const code = runCli(["--dir", tempDir, "--sync", "--ci", "--json"]);
    expect(code).toBe(0);

    const output = logSpy.mock.calls.map((c: unknown[]) => c[0]).join("\n");
    const parsed = JSON.parse(output);
    expect(parsed.missingInExample).toEqual([]);
    expect(parsed.exampleFileExists).toBe(true);
  });

  it("prints package.json version with --version", () => {
    const pkg = JSON.parse(readFileSync(join(process.cwd(), "package.json"), "utf-8"));
    const code = runCli(["--version"]);
    expect(code).toBe(0);
    expect(logSpy).toHaveBeenCalledWith(pkg.version);
  });

  it("fails --ci when .env.example contains a real secret leak", () => {
    writeFileSync(join(tempDir, "src", "index.ts"), "export const k = process.env.STRIPE_KEY;\n");
    writeFileSync(
      join(tempDir, ".env.example"),
      "STRIPE_KEY=sk_live_1234567890abcdef1234\n"
    );

    const code = runCli(["--dir", tempDir, "--ci"]);
    expect(code).toBe(1);

    const output = logSpy.mock.calls.map((c: unknown[]) => String(c[0])).join("\n");
    expect(output).toContain("Possible Real Secret in .env.example");
  });

  it("outputs GitHub Actions annotations with --format github", () => {
    writeFileSync(
      join(tempDir, "src", "db.ts"),
      "export const pw = process.env.NEXT_PUBLIC_DB_PASSWORD;\n"
    );
    writeFileSync(join(tempDir, ".env.example"), "API_TOKEN=ghp_1234567890abcdefghij123456\n");

    const code = runCli(["--dir", tempDir, "--ci", "--format", "github"]);
    expect(code).toBe(1);

    const output = logSpy.mock.calls.map((c: unknown[]) => String(c[0])).join("\n");
    expect(output).toContain("::error file=src/db.ts,line=1,title=Public Secret Exposure::");
    expect(output).toContain("::error file=.env.example,line=1,title=Secret Leak in .env.example::");
    expect(output).toContain("::error file=src/db.ts,line=1,title=Missing in .env.example::");
  });

  it("loads .envdriftrc.json automatically and merges CLI --ignore", () => {
    writeFileSync(
      join(tempDir, "src", "index.ts"),
      "export const a = process.env.CFG_IGNORED;\nexport const b = process.env.CLI_IGNORED;\n"
    );
    writeFileSync(
      join(tempDir, ".envdriftrc.json"),
      JSON.stringify({ ignore: ["CFG_IGNORED"] })
    );
    writeFileSync(join(tempDir, ".env.example"), "");

    const code = runCli(["--dir", tempDir, "--ci", "--ignore", "CLI_IGNORED"]);
    expect(code).toBe(0);
  });

  it("fails --ci --strict on empty values or unused keys", () => {
    writeFileSync(join(tempDir, "src", "index.ts"), "export const a = process.env.API_KEY;\n");
    writeFileSync(join(tempDir, ".env"), "API_KEY=\n");
    writeFileSync(join(tempDir, ".env.example"), "API_KEY=\n");

    expect(runCli(["--dir", tempDir, "--ci"])).toBe(0);
    expect(runCli(["--dir", tempDir, "--ci", "--strict"])).toBe(1);
  });

  it("compares two env files with --diff and respects --ci", () => {
    writeFileSync(join(tempDir, ".env.staging"), "A=1\nB=2\n");
    writeFileSync(join(tempDir, ".env.production"), "A=1\nC=3\n");

    const code = runCli([
      "--dir",
      tempDir,
      "--diff",
      ".env.staging",
      ".env.production",
      "--ci",
      "--json",
    ]);
    expect(code).toBe(1);

    const output = logSpy.mock.calls.map((c: unknown[]) => c[0]).join("\n");
    const parsed = JSON.parse(output);
    expect(parsed.onlyInA).toEqual(["B"]);
    expect(parsed.onlyInB).toEqual(["C"]);
  });

  it("generates Zod schema with --schema", () => {
    writeFileSync(join(tempDir, "src", "index.ts"), "export const url = process.env.API_URL;\n");
    writeFileSync(join(tempDir, ".env.example"), "API_URL=\n");

    const code = runCli(["--dir", tempDir, "--schema"]);
    expect(code).toBe(0);

    const schemaPath = join(tempDir, "env.schema.ts");
    expect(existsSync(schemaPath)).toBe(true);
    expect(readFileSync(schemaPath, "utf-8")).toContain("API_URL: z.string().url(),");
  });

  it("audits monorepo packages with --workspaces", () => {
    writeFileSync(
      join(tempDir, "package.json"),
      JSON.stringify({ name: "mono", workspaces: ["apps/*"] })
    );
    mkdirSync(join(tempDir, "apps", "api", "src"), { recursive: true });
    writeFileSync(join(tempDir, "apps", "api", "src", "index.ts"), "export const k = process.env.SECRET;\n");
    writeFileSync(join(tempDir, "apps", "api", ".env.example"), "");

    const code = runCli(["--dir", tempDir, "--workspaces", "--ci"]);
    expect(code).toBe(1);
  });

  it("prefixes file paths with workspace dir in --workspaces --format github", () => {
    writeFileSync(
      join(tempDir, "package.json"),
      JSON.stringify({ name: "mono", workspaces: ["apps/*"] })
    );
    mkdirSync(join(tempDir, "apps", "api", "src"), { recursive: true });
    writeFileSync(join(tempDir, "apps", "api", "src", "index.ts"), "export const k = process.env.SECRET;\n");
    writeFileSync(join(tempDir, "apps", "api", ".env.example"), "");

    const code = runCli(["--dir", tempDir, "--workspaces", "--ci", "--format", "github"]);
    expect(code).toBe(1);

    const output = logSpy.mock.calls.map((c: unknown[]) => String(c[0])).join("\n");
    expect(output).toContain("::error file=apps/api/src/index.ts,line=1,title=Missing in .env.example::");
  });

  it("respects per-workspace exampleFile config when root does not override --example", () => {
    writeFileSync(
      join(tempDir, "package.json"),
      JSON.stringify({ name: "mono", workspaces: ["apps/*"] })
    );
    mkdirSync(join(tempDir, "apps", "web", "src"), { recursive: true });
    writeFileSync(
      join(tempDir, "apps", "web", ".envdriftrc.json"),
      JSON.stringify({ exampleFile: ".env.sample" })
    );
    writeFileSync(join(tempDir, "apps", "web", "src", "index.ts"), "export const k = process.env.WEB_KEY;\n");
    writeFileSync(join(tempDir, "apps", "web", ".env.sample"), "WEB_KEY=\n");

    const code = runCli(["--dir", tempDir, "--workspaces", "--ci"]);
    expect(code).toBe(0);
  });

  it("outputs GitHub Actions annotations for --diff --format github", () => {
    writeFileSync(join(tempDir, ".env.staging"), "A=1\nB=\n");
    writeFileSync(join(tempDir, ".env.production"), "A=1\nC=3\n");

    const code = runCli([
      "--dir",
      tempDir,
      "--diff",
      ".env.staging",
      ".env.production",
      "--ci",
      "--format",
      "github",
    ]);
    expect(code).toBe(1);

    const output = logSpy.mock.calls.map((c: unknown[]) => String(c[0])).join("\n");
    expect(output).toContain("::error file=.env.production,title=Missing in .env.production::");
    expect(output).toContain("::error file=.env.staging,title=Missing in .env.staging::");
    expect(output).toContain("::warning file=.env.staging,title=Empty Value in .env.staging::");
  });
});
