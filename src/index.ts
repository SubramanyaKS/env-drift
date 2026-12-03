export {
  auditEnv,
  detectSecretExposure,
  detectExampleSecretLeak,
  BUILTIN_ENV_VARS,
  PUBLIC_ENV_PREFIXES,
  SENSITIVE_KEYWORDS,
} from "./analyzer.js";
export { loadConfig } from "./config.js";
export { diffEnvFiles, hasDiffIssues } from "./diff.js";
export { parseEnvContent, parseEnvFile, syncEnvExample } from "./envParser.js";
export {
  extractEnvReferences,
  scanFiles,
  DEFAULT_EXTENSIONS,
  DEFAULT_IGNORE_DIRS,
} from "./scanner.js";
export { generateZodSchema, inferZodRule, writeZodSchema } from "./schemagen.js";
export { generateEnvTypes, writeEnvTypes } from "./typegen.js";
export {
  formatAuditReport,
  formatDiffGitHubAnnotations,
  formatDiffReport,
  formatGitHubAnnotations,
  formatWorkspaceReport,
  hasBlockingIssues,
} from "./reporter.js";
export { auditWorkspaces, discoverWorkspaces } from "./workspaces.js";
export type {
  AuditOptions,
  AuditResult,
  EnvDiffResult,
  EnvDriftConfig,
  EnvReference,
  ExampleSecretLeak,
  ParsedEnvFile,
  SecretExposureWarning,
  WorkspaceAuditItem,
  WorkspaceAuditResult,
} from "./types.js";
