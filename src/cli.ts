import { realpathSync } from "node:fs";
import { relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import pc from "picocolors";
import pkg from "../package.json" with { type: "json" };
import { auditEnv } from "./analyzer.js";
import { loadConfig } from "./config.js";
import { diffEnvFiles, hasDiffIssues } from "./diff.js";
import { syncEnvExample } from "./envParser.js";
import {
  formatAuditReport,
  formatDiffGitHubAnnotations,
  formatDiffReport,
  formatGitHubAnnotations,
  formatWorkspaceReport,
  hasBlockingIssues,
} from "./reporter.js";
import { writeZodSchema } from "./schemagen.js";
import { writeEnvTypes } from "./typegen.js";
import { auditWorkspaces } from "./workspaces.js";

const VERSION = pkg.version;

const HELP_TEXT = `
${pc.bold(pc.cyan("@subramanyaks/env-drift"))} v${VERSION} — Detect environment variable drift and public secret leaks

${pc.bold("Usage:")}
  npx @subramanyaks/env-drift [options]
  npx @subramanyaks/env-drift --diff <fileA> <fileB> [options]

${pc.bold("Options:")}
  -d, --dir <path>          Project directory to scan (default: ".")
      --env <file>          Local env file name (default: ".env")
      --example <file>      Example env file name (default: ".env.example")
      --ignore <vars>       Comma-separated env var names to ignore
      --sync                Safely append missing keys to .env.example as KEY=
      --types               Generate env.d.ts for detected env variables
      --types-out <path>    Output path for --types (default: "env.d.ts")
      --schema              Generate Zod validation schema (env.schema.ts)
      --schema-out <path>   Output path for --schema (default: "env.schema.ts")
      --diff                Compare keys across two env files (e.g. --diff .env.staging .env.production)
      --workspaces          Audit all monorepo workspaces (package.json / pnpm-workspace.yaml)
      --ci                  Exit with code 1 if blocking issues are found
      --strict              In --ci mode, also fail on empty values, unused keys, and duplicates
      --format <type>       Output format: text, json, or github (default: "text")
      --json                Output audit results as JSON (alias for --format json)
  -v, --version             Show version
  -h, --help                Show this help message
`;

export function runCli(argv: string[] = process.argv.slice(2)): number {
  let values: Record<string, string | boolean | undefined>;
  let positionals: string[];

  try {
    const parsed = parseArgs({
      args: argv,
      options: {
        dir: { type: "string", short: "d" },
        env: { type: "string" },
        example: { type: "string" },
        ignore: { type: "string" },
        sync: { type: "boolean", default: false },
        types: { type: "boolean", default: false },
        "types-out": { type: "string" },
        schema: { type: "boolean", default: false },
        "schema-out": { type: "string" },
        diff: { type: "boolean", default: false },
        workspaces: { type: "boolean", default: false },
        ci: { type: "boolean", default: false },
        strict: { type: "boolean", default: false },
        format: { type: "string" },
        json: { type: "boolean", default: false },
        version: { type: "boolean", short: "v", default: false },
        help: { type: "boolean", short: "h", default: false },
      },
      allowPositionals: true,
      strict: true,
    });
    values = parsed.values;
    positionals = parsed.positionals;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error(pc.red(`Error: ${msg}`));
    console.error(pc.dim("Run `env-drift --help` for usage."));
    return 1;
  }

  if (values.help) {
    console.log(HELP_TEXT);
    return 0;
  }

  if (values.version) {
    console.log(VERSION);
    return 0;
  }

  const format = values.json
    ? "json"
    : typeof values.format === "string"
      ? values.format.toLowerCase()
      : "text";

  if (format !== "text" && format !== "json" && format !== "github") {
    console.error(
      pc.red(`Error: Invalid --format "${format}". Expected "text", "json", or "github".`)
    );
    return 1;
  }

  const rootDir = resolve(typeof values.dir === "string" ? values.dir : process.cwd());

  let fileConfig;
  try {
    fileConfig = loadConfig(rootDir);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error(pc.red(`Error: ${msg}`));
    return 1;
  }

  const envFile =
    typeof values.env === "string" ? values.env : fileConfig.envFile;
  const configuredExampleFile =
    typeof values.example === "string"
      ? values.example
      : fileConfig.exampleFile;
  const exampleFile = configuredExampleFile ?? ".env.example";
  const strict = Boolean(values.strict || fileConfig.strict);

  const cliIgnore =
    typeof values.ignore === "string"
      ? values.ignore
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean)
      : [];
  const mergedIgnore = [...(fileConfig.ignore ?? []), ...cliIgnore];

  // Mode 1: Multi-env diff (--diff <fileA> <fileB>)
  if (values.diff) {
    if (positionals.length < 2) {
      console.error(
        pc.red("Error: --diff requires two file paths (e.g. `env-drift --diff .env.staging .env.production`).")
      );
      return 1;
    }

    const diffResult = diffEnvFiles(positionals[0]!, positionals[1]!, {
      rootDir,
      ignore: mergedIgnore.length > 0 ? mergedIgnore : undefined,
    });

    if (format === "json") {
      console.log(JSON.stringify(diffResult, null, 2));
    } else if (format === "github") {
      const annotations = formatDiffGitHubAnnotations(diffResult);
      if (annotations) {
        console.log(annotations);
      }
    } else {
      console.log(formatDiffReport(diffResult));
    }

    if (values.ci && hasDiffIssues(diffResult, { strict })) {
      return 1;
    }
    return 0;
  }

  // Mode 2: Monorepo workspaces (--workspaces)
  if (values.workspaces) {
    const wsResult = auditWorkspaces(rootDir, {
      envFile,
      exampleFile: configuredExampleFile,
      ignore: mergedIgnore.length > 0 ? mergedIgnore : undefined,
      ignoreDirs: fileConfig.ignoreDirs,
      publicPrefixes: fileConfig.publicPrefixes,
      sensitiveKeywords: fileConfig.sensitiveKeywords,
    });

    if (format === "json") {
      console.log(JSON.stringify(wsResult, null, 2));
    } else if (format === "github") {
      const blocks = wsResult.workspaces
        .map((ws) => {
          const relPrefix = relative(wsResult.rootDir, ws.path).replace(/\\/g, "/");
          return formatGitHubAnnotations(ws.result, {
            envFile: envFile ?? ".env",
            exampleFile,
            ci: Boolean(values.ci),
            filePrefix: relPrefix,
          });
        })
        .filter(Boolean);
      if (blocks.length > 0) {
        console.log(blocks.join("\n"));
      }
    } else {
      console.log(
        formatWorkspaceReport(wsResult, {
          envFile: envFile ?? ".env",
          exampleFile,
          ci: Boolean(values.ci),
        })
      );
    }

    if (
      values.ci &&
      wsResult.workspaces.some((ws) => hasBlockingIssues(ws.result, { strict }))
    ) {
      return 1;
    }
    return 0;
  }

  // Mode 3: Standard single-project audit
  const result = auditEnv({
    rootDir,
    envFile,
    exampleFile,
    ignore: mergedIgnore.length > 0 ? mergedIgnore : undefined,
    ignoreDirs: fileConfig.ignoreDirs,
    publicPrefixes: fileConfig.publicPrefixes,
    sensitiveKeywords: fileConfig.sensitiveKeywords,
  });

  if (values.sync && result.missingInExample.length > 0) {
    const examplePath = resolve(rootDir, exampleFile);
    const synced = syncEnvExample(examplePath, result.missingInExample);
    if (synced.added.length > 0) {
      const addedSet = new Set(synced.added);
      result.missingInExample = result.missingInExample.filter((k) => !addedSet.has(k));
      result.exampleFileExists = true;
      if (format === "text") {
        const action = synced.created ? "Created" : "Updated";
        console.log(
          pc.green(`✔ ${action} ${exampleFile} with ${synced.added.length} key(s): ${synced.added.join(", ")}`)
        );
      }
    }
  }

  if (values.types || typeof values["types-out"] === "string") {
    const outFile =
      typeof values["types-out"] === "string" ? values["types-out"] : "env.d.ts";
    const outputPath = resolve(rootDir, outFile);
    const generated = writeEnvTypes(outputPath, result);
    if (format === "text") {
      console.log(pc.green(`✔ Generated ${outFile} (${generated.count} env var(s))`));
    }
  }

  if (values.schema || typeof values["schema-out"] === "string") {
    const outFile =
      typeof values["schema-out"] === "string" ? values["schema-out"] : "env.schema.ts";
    const outputPath = resolve(rootDir, outFile);
    const generated = writeZodSchema(outputPath, result);
    if (format === "text") {
      console.log(pc.green(`✔ Generated ${outFile} (${generated.count} env var(s))`));
    }
  }

  if (format === "json") {
    console.log(JSON.stringify(result, null, 2));
  } else if (format === "github") {
    const annotations = formatGitHubAnnotations(result, {
      envFile: envFile ?? ".env",
      exampleFile,
      ci: Boolean(values.ci),
    });
    if (annotations) {
      console.log(annotations);
    }
  } else {
    console.log(
      formatAuditReport(result, {
        envFile: envFile ?? ".env",
        exampleFile,
        ci: Boolean(values.ci),
      })
    );
  }

  if (values.ci && hasBlockingIssues(result, { strict })) {
    return 1;
  }

  return 0;
}

function isDirectExecution(): boolean {
  const entry = process.argv[1];
  if (!entry) return false;
  try {
    return realpathSync(entry) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return (
      entry.endsWith("cli.js") ||
      entry.endsWith("env-drift") ||
      entry.endsWith("env-drift-cli")
    );
  }
}

if (isDirectExecution()) {
  process.exitCode = runCli();
}
