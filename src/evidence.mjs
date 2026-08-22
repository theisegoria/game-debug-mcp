import { lstat, mkdir, mkdtemp, readdir, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";

import { BUNDLE_SCHEMA, PROOF_AXES, PROOF_STATES, TRACE_SCHEMA } from "./constants.mjs";
import { fail } from "./errors.mjs";
import {
  assertSafeId,
  normalizeRelativePath,
  readRegularFileContained,
  resolveContained,
  sha256,
  statRegularFileContained,
  stableJson,
} from "./fs-guard.mjs";
import { loadProject } from "./project.mjs";
import { semanticDefinition } from "./tensor.mjs";

const MANIFEST_NAME = "manifest.json";
const MAX_ARTIFACT_ROLES = 256;

export function computeBundleSeal(manifest) {
  const unsigned = { ...manifest };
  delete unsigned.bundle_seal;
  return sha256(Buffer.from(stableJson(unsigned), "utf8"));
}

function requireString(object, field) {
  if (typeof object[field] !== "string" || object[field].length === 0) {
    fail("invalid_manifest", `${field} must be a non-empty string`, { field });
  }
}

function requireOptionalString(object, field, context) {
  if (object[field] !== undefined && (typeof object[field] !== "string" || object[field].length === 0)) {
    fail("invalid_manifest", `${context}.${field} must be a non-empty string`, { field: `${context}.${field}` });
  }
}

function validateIdentity(identity) {
  if (!identity || typeof identity !== "object" || Array.isArray(identity)) {
    fail("invalid_identity", "identity must be an object");
  }
  const allowed = new Set([
    "source_revision",
    "workload_id",
    "frame_index",
    "backend",
    "hardware_id",
    "width",
    "height",
    "render_scale",
    "settings_hash",
    "camera_hash",
  ]);
  for (const field of Object.keys(identity)) {
    if (!allowed.has(field)) fail("unknown_identity_field", `Unknown bundle identity field: ${field}`);
  }
  for (const field of [
    "source_revision",
    "workload_id",
    "backend",
    "hardware_id",
    "settings_hash",
    "camera_hash",
  ]) {
    requireString(identity, field);
  }
  if (!Number.isSafeInteger(identity.frame_index) || identity.frame_index < 0) {
    fail("invalid_identity", "identity.frame_index must be a non-negative integer");
  }
  for (const field of ["width", "height"]) {
    if (!Number.isSafeInteger(identity[field]) || identity[field] <= 0) {
      fail("invalid_identity", `identity.${field} must be a positive integer`);
    }
  }
  if (!Number.isFinite(identity.render_scale) || identity.render_scale <= 0) {
    fail("invalid_identity", "identity.render_scale must be a positive finite number");
  }
  return identity;
}

function validateProofAxes(evidence) {
  if (!evidence || typeof evidence !== "object" || Array.isArray(evidence)) {
    fail("invalid_evidence_axes", "evidence must be an object");
  }
  for (const key of Object.keys(evidence)) {
    if (!PROOF_AXES.includes(key)) fail("unknown_proof_axis", `Unknown proof axis: ${key}`);
  }
  for (const [axis, claim] of Object.entries(evidence)) {
    if (!claim || typeof claim !== "object" || !PROOF_STATES.includes(claim.status)) {
      fail("invalid_proof_axis", `Evidence axis ${axis} needs a supported status`, { axis });
    }
    const allowed = new Set(["status", "receipt", "receipt_sha256", "authority", "note"]);
    for (const field of Object.keys(claim)) {
      if (!allowed.has(field)) fail("unknown_proof_field", `Unknown field on evidence axis ${axis}: ${field}`);
    }
    if (claim.receipt !== undefined) normalizeRelativePath(claim.receipt, `evidence.${axis}.receipt`);
    if (claim.receipt_sha256 !== undefined && !/^[a-f0-9]{64}$/.test(claim.receipt_sha256)) {
      fail("invalid_hash", `evidence.${axis}.receipt_sha256 must be a lowercase SHA-256 digest`);
    }
    if (claim.receipt_sha256 !== undefined && claim.receipt === undefined) {
      fail("orphan_receipt_hash", `evidence.${axis}.receipt_sha256 requires receipt`);
    }
    if (["observed", "passed", "failed"].includes(claim.status) && claim.receipt === undefined) {
      fail("missing_proof_receipt", `Evidence status ${claim.status} requires a receipt`, { axis });
    }
    for (const field of ["authority", "note"]) {
      if (claim[field] !== undefined && typeof claim[field] !== "string") {
        fail("invalid_proof_field", `evidence.${axis}.${field} must be a string`);
      }
    }
  }
  return evidence;
}

function validateArtifactEntry(entry, field) {
  if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
    fail("invalid_artifact", `${field} must be an object`);
  }
  const isBuffer = field.startsWith("buffers[");
  const allowed = new Set(
    isBuffer
      ? ["semantic", "kind", "path", "sha256", "color_space", "encoding", "mime_type"]
      : ["path", "sha256", "schema", "mime_type"],
  );
  for (const key of Object.keys(entry)) {
    if (!allowed.has(key)) fail("unknown_artifact_field", `Unknown field on ${field}: ${key}`);
  }
  normalizeRelativePath(entry.path, `${field}.path`);
  if (entry.sha256 !== undefined && !/^[a-f0-9]{64}$/.test(entry.sha256)) {
    fail("invalid_hash", `${field}.sha256 must be a lowercase SHA-256 hex digest`);
  }
  for (const key of isBuffer ? ["color_space", "mime_type"] : ["schema", "mime_type"]) {
    requireOptionalString(entry, key, field);
  }
  if (isBuffer && entry.encoding !== undefined && !["unorm", "signed"].includes(entry.encoding)) {
    fail("invalid_artifact", `${field}.encoding must be unorm or signed`);
  }
  return entry;
}

export function validateManifestStructure(manifest, expectedBundleId = undefined, { requireSealed = false } = {}) {
  if (!manifest || typeof manifest !== "object" || Array.isArray(manifest)) {
    fail("invalid_manifest", "Bundle manifest must be a JSON object");
  }
  if (manifest.schema !== BUNDLE_SCHEMA) {
    fail("unsupported_bundle_schema", `Expected ${BUNDLE_SCHEMA}`, { actual: manifest.schema });
  }
  const allowedManifestFields = new Set([
    "schema",
    "bundle_id",
    "suite_id",
    "set_id",
    "case_id",
    "created_at",
    "producer",
    "identity",
    "buffers",
    "graph",
    "trace",
    "capture_receipt",
    "review",
    "evidence",
    "bundle_seal",
    "notes",
  ]);
  for (const field of Object.keys(manifest)) {
    if (!allowedManifestFields.has(field)) fail("unknown_manifest_field", `Unknown manifest field: ${field}`);
  }
  for (const field of ["bundle_id", "suite_id", "set_id", "case_id"]) {
    assertSafeId(manifest[field], field);
  }
  if (manifest.created_at !== undefined) {
    if (typeof manifest.created_at !== "string" || !Number.isFinite(Date.parse(manifest.created_at))) {
      fail("invalid_manifest", "created_at must be a valid date-time string");
    }
  }
  if (manifest.producer !== undefined) {
    if (!manifest.producer || typeof manifest.producer !== "object" || Array.isArray(manifest.producer)) {
      fail("invalid_manifest", "producer must be an object");
    }
    const allowedProducerFields = new Set(["name", "version", "mode"]);
    for (const field of Object.keys(manifest.producer)) {
      if (!allowedProducerFields.has(field)) fail("unknown_producer_field", `Unknown producer field: ${field}`);
    }
    requireString(manifest.producer, "name");
    requireString(manifest.producer, "version");
    requireOptionalString(manifest.producer, "mode", "producer");
  }
  if (manifest.notes !== undefined && typeof manifest.notes !== "string") {
    fail("invalid_manifest", "notes must be a string");
  }
  if (expectedBundleId !== undefined && manifest.bundle_id !== expectedBundleId) {
    fail("bundle_id_mismatch", "Manifest bundle_id does not match its directory", {
      expected: expectedBundleId,
      actual: manifest.bundle_id,
    });
  }
  validateIdentity(manifest.identity);
  if (
    !Array.isArray(manifest.buffers) ||
    manifest.buffers.length === 0 ||
    manifest.buffers.length > MAX_ARTIFACT_ROLES
  ) {
    fail("invalid_manifest", `buffers must contain between 1 and ${MAX_ARTIFACT_ROLES} entries`);
  }
  const semantics = new Set();
  const paths = new Set();
  for (let index = 0; index < manifest.buffers.length; index += 1) {
    const buffer = validateArtifactEntry(manifest.buffers[index], `buffers[${index}]`);
    if (typeof buffer.semantic !== "string" || buffer.semantic.length > 128 || semantics.has(buffer.semantic)) {
      fail("duplicate_semantic", `Buffer semantic is missing or duplicated: ${buffer.semantic}`);
    }
    semanticDefinition(buffer.semantic, buffer.kind);
    const normalizedPath = normalizeRelativePath(buffer.path, `buffers[${index}].path`);
    if (paths.has(normalizedPath)) fail("duplicate_artifact_path", `Artifact path is duplicated: ${normalizedPath}`);
    paths.add(normalizedPath);
    semantics.add(buffer.semantic);
  }
  for (const field of ["graph", "trace", "capture_receipt", "review"]) {
    if (manifest[field] !== undefined) {
      const artifact = validateArtifactEntry(manifest[field], field);
      const normalizedPath = normalizeRelativePath(artifact.path, `${field}.path`);
      if (paths.has(normalizedPath)) fail("duplicate_artifact_path", `Artifact path is duplicated: ${normalizedPath}`);
      paths.add(normalizedPath);
    }
  }
  validateProofAxes(manifest.evidence);
  const receiptPaths = new Set();
  for (const [axis, claim] of Object.entries(manifest.evidence)) {
    if (!claim.receipt) continue;
    const normalizedPath = normalizeRelativePath(claim.receipt, `evidence.${axis}.receipt`);
    if (paths.has(normalizedPath) || receiptPaths.has(normalizedPath)) {
      fail("duplicate_artifact_path", `Proof receipt path aliases another evidence role: ${normalizedPath}`, { axis });
    }
    receiptPaths.add(normalizedPath);
  }
  if (manifest.trace?.schema !== undefined && manifest.trace.schema !== TRACE_SCHEMA) {
    fail("unsupported_trace_schema", `Expected trace schema ${TRACE_SCHEMA}`);
  }
  if (manifest.bundle_seal !== undefined && !/^[a-f0-9]{64}$/.test(manifest.bundle_seal)) {
    fail("invalid_bundle_seal", "bundle_seal must be a lowercase SHA-256 digest");
  }
  if (requireSealed) {
    if (!manifest.bundle_seal) fail("unsealed_bundle", "Project evidence bundle has no bundle_seal");
    for (const entry of artifactEntries(manifest)) {
      if (!entry.sha256) fail("unsealed_artifact", `Project evidence artifact has no SHA-256 seal: ${entry.role}`);
    }
  }
  return manifest;
}

export function artifactEntries(manifest) {
  const entries = manifest.buffers.map((entry) => ({ ...entry, role: `buffer:${entry.semantic}` }));
  for (const field of ["graph", "trace", "capture_receipt", "review"]) {
    if (manifest[field]) entries.push({ ...manifest[field], role: field });
  }
  for (const [axis, claim] of Object.entries(manifest.evidence ?? {})) {
    if (claim.receipt) {
      entries.push({ path: claim.receipt, sha256: claim.receipt_sha256, role: `proof:${axis}` });
    }
  }
  return entries;
}

async function assertDistinctArtifactFiles(bundleRoot, manifest, limits) {
  const entries = artifactEntries(manifest);
  if (entries.length > MAX_ARTIFACT_ROLES) {
    fail("too_many_artifacts", `Bundle exceeds the ${MAX_ARTIFACT_ROLES}-artifact safety limit`);
  }
  const identities = new Map();
  for (const entry of entries) {
    const artifact = await statRegularFileContained(bundleRoot, entry.path, {
      maxBytes: limits.maxArtifactBytes,
      field: entry.role,
    });
    const prior = identities.get(artifact.identity);
    if (prior !== undefined) {
      fail("duplicate_artifact_identity", "Two evidence roles resolve to the same physical file", {
        first_role: prior,
        second_role: entry.role,
      });
    }
    identities.set(artifact.identity, entry.role);
  }
}

export async function loadBundle(projectOrRoot, bundleId) {
  assertSafeId(bundleId, "bundle_id");
  const project = typeof projectOrRoot === "string" ? await loadProject(projectOrRoot) : projectOrRoot;
  const bundleRoot = path.join(project.evidenceRoot, bundleId);
  const info = await lstat(bundleRoot).catch(() => fail("bundle_not_found", `Unknown bundle: ${bundleId}`));
  if (!info.isDirectory() || info.isSymbolicLink()) fail("invalid_bundle", `Bundle is not a regular directory: ${bundleId}`);
  const artifact = await readRegularFileContained(bundleRoot, MANIFEST_NAME, {
    maxBytes: Math.min(project.limits.maxArtifactBytes, 4 * 1024 * 1024),
    field: "manifest",
  });
  let manifest;
  try {
    manifest = JSON.parse(artifact.bytes.toString("utf8"));
  } catch (error) {
    fail("invalid_manifest", `Could not parse ${bundleId}/${MANIFEST_NAME}`, { cause: error.message });
  }
  validateManifestStructure(manifest, bundleId, { requireSealed: true });
  const computedSeal = computeBundleSeal(manifest);
  if (computedSeal !== manifest.bundle_seal) {
    fail("bundle_seal_mismatch", "Manifest fields do not match bundle_seal", {
      expected: manifest.bundle_seal,
      actual: computedSeal,
    });
  }
  await assertDistinctArtifactFiles(bundleRoot, manifest, project.limits);
  return { project, bundleRoot, manifest };
}

export async function listBundles(projectOrRoot, filters = {}) {
  const project = typeof projectOrRoot === "string" ? await loadProject(projectOrRoot) : projectOrRoot;
  const names = await readdir(project.evidenceRoot, { withFileTypes: true }).catch((error) => {
    fail("evidence_root_missing", "Evidence root is unavailable", { cause: error.message });
  });
  const output = [];
  for (const entry of names.sort((a, b) => a.name.localeCompare(b.name))) {
    if (!entry.isDirectory() || entry.isSymbolicLink() || entry.name.startsWith(".")) continue;
    if (output.length >= project.limits.maxBundles) fail("too_many_bundles", "Bundle count exceeds configured limit");
    const bundle = await loadBundle(project, entry.name);
    const { manifest } = bundle;
    if (filters.suite_id && manifest.suite_id !== filters.suite_id) continue;
    if (filters.set_id && manifest.set_id !== filters.set_id) continue;
    if (filters.case_id && manifest.case_id !== filters.case_id) continue;
    output.push({
      bundle_id: manifest.bundle_id,
      suite_id: manifest.suite_id,
      set_id: manifest.set_id,
      case_id: manifest.case_id,
      identity: manifest.identity,
      buffers: manifest.buffers.map(({ semantic }) => semantic),
      declared_proof_axes: Object.fromEntries(
        PROOF_AXES.map((axis) => [axis, manifest.evidence[axis]?.status ?? "unproven"]),
      ),
    });
  }
  return output;
}

export async function validateBundle(projectOrRoot, bundleId) {
  const bundle = await loadBundle(projectOrRoot, bundleId);
  const artifacts = [];
  for (const entry of artifactEntries(bundle.manifest)) {
    const artifact = await readRegularFileContained(bundle.bundleRoot, entry.path, {
      maxBytes: bundle.project.limits.maxArtifactBytes,
      field: entry.role,
    });
    const actual = sha256(artifact.bytes);
    if (!entry.sha256) fail("unsealed_artifact", `Artifact has no SHA-256 seal: ${entry.role}`);
    if (actual !== entry.sha256) {
      fail("hash_mismatch", `Artifact hash mismatch: ${entry.role}`, {
        expected: entry.sha256,
        actual,
      });
    }
    artifacts.push({ role: entry.role, path: entry.path, bytes: artifact.info.size, sha256: actual });
  }
  const computedSeal = computeBundleSeal(bundle.manifest);
  if (!bundle.manifest.bundle_seal) fail("unsealed_bundle", "Manifest has no bundle_seal");
  if (computedSeal !== bundle.manifest.bundle_seal) {
    fail("bundle_seal_mismatch", "Manifest fields do not match bundle_seal", {
      expected: bundle.manifest.bundle_seal,
      actual: computedSeal,
    });
  }
  return {
    valid: true,
    bundle_id: bundleId,
    artifacts,
    artifact_count: artifacts.length,
    total_bytes: artifacts.reduce((total, artifact) => total + artifact.bytes, 0),
    bundle_seal: computedSeal,
    integrity_scope: "Artifact bytes and manifest fields; this is integrity evidence, not producer authenticity.",
    declared_proof_axes: Object.fromEntries(
      PROOF_AXES.map((axis) => [axis, bundle.manifest.evidence[axis]?.status ?? "unproven"]),
    ),
  };
}

export function findBuffer(manifest, semantic) {
  const entry = manifest.buffers.find((buffer) => buffer.semantic === semantic);
  if (!entry) fail("buffer_not_found", `Bundle ${manifest.bundle_id} has no ${semantic} buffer`);
  return entry;
}

async function copyAndSealArtifacts(sourceRoot, destinationRoot, manifest, limits) {
  const sealed = structuredClone(manifest);
  for (const entry of artifactEntries(sealed)) {
    const source = await readRegularFileContained(sourceRoot, entry.path, {
      maxBytes: limits.maxArtifactBytes,
      field: entry.role,
    });
    const destination = resolveContained(destinationRoot, entry.path, entry.role);
    await mkdir(path.dirname(destination), { recursive: true });
    await writeFile(destination, source.bytes, { flag: "wx" });
    entry.sha256 = sha256(source.bytes);
    const target = sealed.buffers.find((buffer) => `buffer:${buffer.semantic}` === entry.role) ?? sealed[entry.role];
    if (target) target.sha256 = entry.sha256;
    if (entry.role.startsWith("proof:")) {
      sealed.evidence[entry.role.slice(6)].receipt_sha256 = entry.sha256;
    }
  }
  sealed.bundle_seal = computeBundleSeal(sealed);
  await writeFile(path.join(destinationRoot, MANIFEST_NAME), `${JSON.stringify(sealed, null, 2)}\n`, { flag: "wx" });
  return sealed;
}

export async function ingestBundle(projectRoot, sourceManifestPath) {
  const project = await loadProject(projectRoot);
  const absoluteManifest = path.resolve(sourceManifestPath);
  let manifest;
  try {
    const sourceManifest = await readRegularFileContained(path.dirname(absoluteManifest), path.basename(absoluteManifest), {
      maxBytes: Math.min(project.limits.maxArtifactBytes, 4 * 1024 * 1024),
      field: "source_manifest",
    });
    manifest = JSON.parse(sourceManifest.bytes.toString("utf8"));
  } catch (error) {
    fail("invalid_manifest", "Source manifest could not be parsed", { cause: error.message });
  }
  validateManifestStructure(manifest);
  const destination = path.join(project.evidenceRoot, manifest.bundle_id);
  const destinationExists = await lstat(destination).then(
    () => true,
    () => false,
  );
  if (destinationExists) fail("bundle_exists", `Bundle already exists: ${manifest.bundle_id}`);
  const stagingParent = await mkdtemp(path.join(project.evidenceRoot, ".incoming-"));
  const staging = path.join(stagingParent, manifest.bundle_id);
  await mkdir(staging);
  try {
    const sealed = await copyAndSealArtifacts(path.dirname(absoluteManifest), staging, manifest, project.limits);
    await rename(staging, destination);
    return { bundle_id: sealed.bundle_id, destination, bundle_seal: sealed.bundle_seal };
  } finally {
    await rm(stagingParent, { recursive: true, force: true });
  }
}

export async function writeSealedBundle(destination, manifest, artifacts) {
  validateManifestStructure(manifest);
  await mkdir(destination, { recursive: false });
  for (const [relative, bytes] of Object.entries(artifacts)) {
    const absolute = resolveContained(destination, relative);
    await mkdir(path.dirname(absolute), { recursive: true });
    await writeFile(absolute, bytes, { flag: "wx" });
  }
  const sealed = structuredClone(manifest);
  for (const entry of artifactEntries(sealed)) {
    const artifact = await readRegularFileContained(destination, entry.path);
    entry.sha256 = sha256(artifact.bytes);
    const target = sealed.buffers.find((buffer) => `buffer:${buffer.semantic}` === entry.role) ?? sealed[entry.role];
    if (target) target.sha256 = entry.sha256;
    if (entry.role.startsWith("proof:")) {
      sealed.evidence[entry.role.slice(6)].receipt_sha256 = entry.sha256;
    }
  }
  sealed.bundle_seal = computeBundleSeal(sealed);
  await writeFile(path.join(destination, MANIFEST_NAME), `${JSON.stringify(sealed, null, 2)}\n`, { flag: "wx" });
  return sealed;
}
