import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { auditEnv } from "../src/analyzer.js";
import { generateZodSchema, inferZodRule, writeZodSchema } from "../src/schemagen.js";

describe("schemagen", () => {
  let tempDir: string;

  beforeEach(() => {
    tempDir = mkdtempSync(join(tmpdir(), "env-drift-schema-"));
    mkdirSync(join(tempDir, "src"), { recursive: true });
  });

  afterEach(() => {
    rmSync(tempDir, { recursive: true, force: true });
  });

  it("infers sensible Zod validators from key names", () => {
    expect(inferZodRule("DATABASE_URL")).toBe("z.string().url()");
    expect(inferZodRule("PORT")).toBe("z.coerce.number()");
    expect(inferZodRule("REQUEST_TIMEOUT")).toBe("z.coerce.number()");
    expect(inferZodRule("ENABLE_CACHE")).toBe("z.coerce.boolean()");
    expect(inferZodRule("STRIPE_KEY")).toBe("z.string().min(1)");
  });

  it("generates and writes a Zod schema file", () => {
    writeFileSync(
      join(tempDir, "src", "app.ts"),
      `
const url = process.env.API_URL;
const port = process.env.PORT;
const key = process.env.API_KEY;
`
    );

    const audit = auditEnv({ rootDir: tempDir });
    const schema = generateZodSchema(audit);
    expect(schema).toContain('import { z } from "zod";');
    expect(schema).toContain("API_URL: z.string().url(),");
    expect(schema).toContain("PORT: z.coerce.number(),");
    expect(schema).toContain("API_KEY: z.string().min(1),");
    expect(schema).toContain("envSchema.parse(process.env)");

    const outPath = join(tempDir, "config", "env.schema.ts");
    const res = writeZodSchema(outPath, audit);
    expect(res.count).toBe(3);
    expect(readFileSync(outPath, "utf-8")).toBe(schema);
  });

  it("uses import.meta.env when only Vite/import.meta.env keys are detected", () => {
    writeFileSync(
      join(tempDir, "src", "client.ts"),
      "export const url = import.meta.env.VITE_API_URL;\n"
    );
    const audit = auditEnv({ rootDir: tempDir });
    const schema = generateZodSchema(audit);
    expect(schema).toContain("envSchema.parse(import.meta.env)");
  });
});
