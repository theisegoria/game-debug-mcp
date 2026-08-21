import { lstat, mkdir, realpath, writeFile } from "node:fs/promises";
import path from "node:path";

import { DEFAULT_LIMITS, PROJECT_SCHEMA, PROOF_AXES } from "./constants.mjs";
import { assertContainedRealPath, assertSafeId, readRegularFileContained } from "./fs-guard.mjs";
import { fail } from "./errors.mjs";

export const CONFIG_RELATIVE_PATH = path.join(".game-debug", "config.json");

export function defaultProjectConfig(projectId) {
  return {
    schema: PROJECT_SCHEMA,
    project_id: assertSafeId(projectId, "project_id"),
    evidence_root: ".game-debug/evidence",
    frame_budget_ms: 16.667,
    limits: { ...DEFAULT_LIMITS },
    proof_axes: Object.fromEntries(PROOF_AXES.map((axis) => [axis, "unproven"])),
  };
}

export async function initProject(projectRoot, { projectId, force = false } = {}) {
  const requestedRoot = path.resolve(projectRoot);
  if (requestedRoot === path.parse(requestedRoot).root) fail("unsafe_project_root", "Refusing to initialize a filesystem root");
  await mkdir(requestedRoot, { recursive: true });
  const root = await realpath(requestedRoot);
  const debugRoot = path.join(root, ".game-debug");
  const existingDebug = await lstat(debugRoot).catch(() => null);
  if (existingDebug && (!existingDebug.isDirectory() || existingDebug.isSymbolicLink())) {
    fail("unsafe_debug_root", ".game-debug must be a regular directory, not a symbolic link");
  }
  const configPath = path.join(root, CONFIG_RELATIVE_PATH);
  const inferredId = path.basename(root).replaceAll(/[^A-Za-z0-9._-]/g, "-") || "game";
  const chosenId = projectId ?? inferredId;
  const existingInfo = await lstat(configPath).catch(() => null);
  if (existingInfo) {
    if (!existingInfo.isFile() || existingInfo.isSymbolicLink()) {
      fail("unsafe_project_config", "Project config must be a regular file, not a symbolic link");
    }
    if (!force) fail("project_exists", `Project is already initialized: ${configPath}`);
  }
  const config = defaultProjectConfig(chosenId);
  await mkdir(path.join(debugRoot, "evidence"), { recursive: true });
  const evidenceInfo = await lstat(path.join(debugRoot, "evidence"));
  if (!evidenceInfo.isDirectory() || evidenceInfo.isSymbolicLink()) {
    fail("unsafe_evidence_root", "Evidence root must be a regular directory, not a symbolic link");
  }
  await writeFile(configPath, `${JSON.stringify(config, null, 2)}\n`, { flag: force ? "w" : "wx" });
  return { project_root: root, config_path: configPath, config };
}

export function validateProjectConfig(config) {
  if (!config || typeof config !== "object" || Array.isArray(config)) {
    fail("invalid_project", "Project config must be a JSON object");
  }
  if (config.schema !== PROJECT_SCHEMA) {
    fail("unsupported_project_schema", `Expected ${PROJECT_SCHEMA}`, { actual: config.schema });
  }
  const allowed = new Set(["schema", "project_id", "evidence_root", "frame_budget_ms", "limits", "proof_axes"]);
  for (const field of Object.keys(config)) {
    if (!allowed.has(field)) fail("unknown_project_field", `Unknown project config field: ${field}`);
  }
  assertSafeId(config.project_id, "project_id");
  if (config.evidence_root !== ".game-debug/evidence") {
    fail("unsafe_evidence_root", "evidence_root must be .game-debug/evidence in schema v1");
  }
  if (!Number.isFinite(config.frame_budget_ms) || config.frame_budget_ms <= 0) {
    fail("invalid_frame_budget", "frame_budget_ms must be a positive finite number");
  }
  if (config.limits !== undefined) {
    if (!config.limits || typeof config.limits !== "object" || Array.isArray(config.limits)) {
      fail("invalid_limits", "limits must be an object");
    }
    for (const [name, value] of Object.entries(config.limits)) {
      if (!(name in DEFAULT_LIMITS)) fail("unknown_limit", `Unknown safety limit: ${name}`);
      if (!Number.isSafeInteger(value) || value <= 0) fail("invalid_limit", `${name} must be a positive safe integer`);
    }
  }
  if (config.proof_axes !== undefined) {
    if (!config.proof_axes || typeof config.proof_axes !== "object" || Array.isArray(config.proof_axes)) {
      fail("invalid_proof_axes", "proof_axes must be an object");
    }
    for (const [axis, state] of Object.entries(config.proof_axes)) {
      if (!PROOF_AXES.includes(axis) || state !== "unproven") {
        fail("invalid_proof_axes", "Project proof_axes may only initialize known axes to unproven", { axis, state });
      }
    }
  }
  return config;
}

export async function loadProject(projectRoot) {
  const requestedRoot = path.resolve(projectRoot);
  const root = await realpath(requestedRoot).catch((error) => {
    fail("project_not_initialized", "Project root is unavailable", { cause: error.message });
  });
  const debugPath = path.join(root, ".game-debug");
  const debugInfo = await lstat(debugPath).catch((error) => {
    fail("project_not_initialized", `Could not read ${CONFIG_RELATIVE_PATH}`, { cause: error.message });
  });
  if (!debugInfo.isDirectory() || debugInfo.isSymbolicLink()) {
    fail("unsafe_debug_root", ".game-debug must be a regular directory, not a symbolic link");
  }
  const debugRoot = assertContainedRealPath(root, await realpath(debugPath), ".game-debug");
  const configPath = path.join(debugRoot, "config.json");
  const configArtifact = await readRegularFileContained(debugRoot, "config.json", {
    maxBytes: 1024 * 1024,
    field: "project_config",
  });
  let parsed;
  try {
    parsed = JSON.parse(configArtifact.bytes.toString("utf8"));
  } catch (error) {
    fail("project_not_initialized", `Could not read ${CONFIG_RELATIVE_PATH}`, {
      cause: error.message,
    });
  }
  const config = validateProjectConfig(parsed);
  const evidenceRoot = path.join(debugRoot, "evidence");
  const evidenceInfo = await lstat(evidenceRoot).catch((error) => {
    fail("evidence_root_missing", "Evidence root is unavailable", { cause: error.message });
  });
  if (!evidenceInfo.isDirectory() || evidenceInfo.isSymbolicLink()) {
    fail("unsafe_evidence_root", "Evidence root must be a regular directory, not a symbolic link");
  }
  assertContainedRealPath(root, await realpath(evidenceRoot), "evidence_root");
  return {
    root,
    configPath,
    config,
    evidenceRoot,
    limits: Object.fromEntries(
      Object.entries(DEFAULT_LIMITS).map(([name, hardLimit]) => [
        name,
        Math.min(hardLimit, config.limits?.[name] ?? hardLimit),
      ]),
    ),
  };
}
