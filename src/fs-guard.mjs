import { createHash } from "node:crypto";
import { constants as fsConstants } from "node:fs";
import { lstat, open, realpath } from "node:fs/promises";
import path from "node:path";

import { DEFAULT_LIMITS } from "./constants.mjs";
import { fail } from "./errors.mjs";

export function assertSafeId(value, field = "id") {
  if (typeof value !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(value)) {
    fail("invalid_id", `${field} must contain only letters, digits, dot, underscore, or hyphen`, {
      field,
    });
  }
  return value;
}

export function normalizeRelativePath(value, field = "path") {
  if (typeof value !== "string" || value.length === 0 || value.includes("\0")) {
    fail("invalid_path", `${field} must be a non-empty relative path`, { field });
  }
  const normalized = path.posix.normalize(value.replaceAll("\\", "/"));
  if (
    normalized === "." ||
    normalized.startsWith("../") ||
    normalized === ".." ||
    path.posix.isAbsolute(normalized)
  ) {
    fail("path_escape", `${field} must stay inside its evidence bundle`, { field, value });
  }
  return normalized;
}

export function resolveContained(root, relative, field = "path") {
  const safeRelative = normalizeRelativePath(relative, field);
  const absoluteRoot = path.resolve(root);
  const absolute = path.resolve(absoluteRoot, safeRelative);
  if (absolute !== absoluteRoot && !absolute.startsWith(`${absoluteRoot}${path.sep}`)) {
    fail("path_escape", `${field} resolves outside its evidence bundle`, { field, relative });
  }
  return absolute;
}

export function assertContainedRealPath(rootReal, candidateReal, field = "path") {
  if (candidateReal !== rootReal && !candidateReal.startsWith(`${rootReal}${path.sep}`)) {
    fail("path_escape", `${field} resolves outside its trusted root`, { field });
  }
  return candidateReal;
}

async function rejectSymlinkComponents(rootReal, relative, field) {
  let current = rootReal;
  for (const component of normalizeRelativePath(relative, field).split("/")) {
    current = path.join(current, component);
    const info = await lstat(current).catch((error) => {
      fail("artifact_missing", `Artifact does not exist: ${relative}`, { field, cause: error.code });
    });
    if (info.isSymbolicLink()) {
      fail("symlink_refused", `Symbolic links are not accepted in evidence paths: ${relative}`, { field });
    }
  }
}

export async function readRegularFileContained(
  root,
  relative,
  { maxBytes = DEFAULT_LIMITS.maxArtifactBytes, field = "path" } = {},
) {
  const absolute = resolveContained(root, relative, field);
  const rootReal = await realpath(root);
  await rejectSymlinkComponents(rootReal, relative, field);
  const resolved = assertContainedRealPath(rootReal, await realpath(absolute), field);
  const noFollow = fsConstants.O_NOFOLLOW ?? 0;
  let handle;
  try {
    handle = await open(resolved, fsConstants.O_RDONLY | noFollow);
  } catch (error) {
    fail(error.code === "ELOOP" ? "symlink_refused" : "artifact_open_failed", `Could not safely open artifact: ${relative}`, {
      field,
      cause: error.code,
    });
  }
  try {
    const info = await handle.stat();
    if (!info.isFile()) fail("not_regular_file", `Evidence artifact is not a regular file: ${relative}`, { field });
    if (info.size > maxBytes) {
      fail("artifact_too_large", `Evidence artifact exceeds the configured byte limit: ${relative}`, {
        bytes: info.size,
        maxBytes,
      });
    }
    const bytes = await handle.readFile();
    if (bytes.length > maxBytes) {
      fail("artifact_too_large", `Evidence artifact grew beyond the configured byte limit: ${relative}`, {
        bytes: bytes.length,
        maxBytes,
      });
    }
    return { absolute: resolved, bytes, info };
  } finally {
    await handle.close();
  }
}

export function sha256(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}

export async function sha256File(absolute, maxBytes = DEFAULT_LIMITS.maxArtifactBytes) {
  const handle = await open(absolute, fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW ?? 0));
  try {
    const info = await handle.stat();
    if (!info.isFile() || info.size > maxBytes) {
      fail("artifact_refused", "Cannot hash a non-regular or oversized artifact", {
        absolute,
        bytes: info.size,
        maxBytes,
      });
    }
    const bytes = await handle.readFile();
    if (bytes.length > maxBytes) fail("artifact_too_large", "Artifact grew beyond the hashing limit");
    return sha256(bytes);
  } finally {
    await handle.close();
  }
}

export function stableJson(value) {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.keys(value)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${stableJson(value[key])}`)
      .join(",")}}`;
  }
  return JSON.stringify(value);
}
