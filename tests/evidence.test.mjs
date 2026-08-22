import assert from "node:assert/strict";
import { link, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { createDemoProject } from "../src/demo.mjs";
import {
  computeBundleSeal,
  loadBundle,
  validateBundle,
  validateManifestStructure,
} from "../src/evidence.mjs";
import { loadProject } from "../src/project.mjs";

async function fixture() {
  const temporary = await mkdtemp(path.join(os.tmpdir(), "game-debug-evidence-test-"));
  const project = path.join(temporary, "demo");
  await createDemoProject(project);
  return { temporary, project };
}

test("sealed demo bundle validates every artifact", async (context) => {
  const { temporary, project } = await fixture();
  context.after(() => rm(temporary, { recursive: true, force: true }));
  const result = await validateBundle(project, "baseline-material-shift");
  assert.equal(result.valid, true);
  assert.equal(result.artifact_count, 8);
  assert.match(result.bundle_seal, /^[a-f0-9]{64}$/);
});

test("tampered artifact fails exact hash validation", async (context) => {
  const { temporary, project } = await fixture();
  context.after(() => rm(temporary, { recursive: true, force: true }));
  const artifact = path.join(project, ".game-debug", "evidence", "candidate-material-shift", "buffers", "ao.npy");
  const bytes = await readFile(artifact);
  bytes[bytes.length - 1] ^= 1;
  await writeFile(artifact, bytes);
  await assert.rejects(() => validateBundle(project, "candidate-material-shift"), /hash mismatch/i);
});

test("manifest traversal is rejected before file access", () => {
  const manifest = {
    schema: "org.gamedebug.frame_bundle.v1",
    bundle_id: "bad",
    suite_id: "suite",
    set_id: "candidate",
    case_id: "case",
    identity: {
      source_revision: "rev",
      workload_id: "work",
      frame_index: 1,
      backend: "test",
      hardware_id: "test-device",
      width: 1,
      height: 1,
      render_scale: 1,
      settings_hash: "settings",
      camera_hash: "camera",
    },
    buffers: [{ semantic: "beauty", path: "../secret.png" }],
    evidence: {},
  };
  assert.throws(() => validateManifestStructure(manifest), /stay inside its evidence bundle/);
});

test("symlinked evidence artifacts are refused", async (context) => {
  const { temporary, project } = await fixture();
  context.after(() => rm(temporary, { recursive: true, force: true }));
  const bundle = await loadBundle(project, "baseline-missing-geometry");
  const target = path.join(temporary, "outside.npy");
  await writeFile(target, Buffer.from("outside"));
  const entry = bundle.manifest.buffers[0];
  const artifact = path.join(bundle.bundleRoot, entry.path);
  await rm(artifact);
  await symlink(target, artifact);
  await assert.rejects(() => validateBundle(project, bundle.manifest.bundle_id), /Symbolic links are not accepted/);
});

test("two semantic roles cannot alias one physical artifact", async (context) => {
  const { temporary, project } = await fixture();
  context.after(() => rm(temporary, { recursive: true, force: true }));
  const bundleRoot = path.join(project, ".game-debug", "evidence", "baseline-material-shift");
  const manifestPath = path.join(bundleRoot, "manifest.json");
  const manifest = JSON.parse(await readFile(manifestPath, "utf8"));
  const source = path.join(bundleRoot, manifest.buffers[0].path);
  const aliasRelative = "buffers/physical-alias.png";
  await link(source, path.join(bundleRoot, aliasRelative));
  manifest.buffers[1].path = aliasRelative;
  manifest.buffers[1].sha256 = manifest.buffers[0].sha256;
  manifest.bundle_seal = computeBundleSeal(manifest);
  await writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
  await assert.rejects(
    () => loadBundle(project, manifest.bundle_id),
    (error) => error?.code === "hard_link_refused" || error?.code === "duplicate_artifact_identity",
  );
});

test("case-equivalent artifact roles are rejected on case-insensitive volumes", async (context) => {
  const { temporary, project } = await fixture();
  context.after(() => rm(temporary, { recursive: true, force: true }));
  const bundleRoot = path.join(project, ".game-debug", "evidence", "baseline-material-shift");
  const manifestPath = path.join(bundleRoot, "manifest.json");
  const manifest = JSON.parse(await readFile(manifestPath, "utf8"));
  const sourceEntry = manifest.buffers.find((entry) => entry.semantic === "beauty");
  const caseAlias = sourceEntry.path.replace("beauty.png", "BEAUTY.PNG");
  try {
    await readFile(path.join(bundleRoot, caseAlias));
  } catch {
    context.skip("fixture volume is case-sensitive");
    return;
  }
  const targetEntry = manifest.buffers.find((entry) => entry.semantic === "albedo");
  targetEntry.path = caseAlias;
  targetEntry.sha256 = sourceEntry.sha256;
  manifest.bundle_seal = computeBundleSeal(manifest);
  await writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
  await assert.rejects(
    () => loadBundle(project, manifest.bundle_id),
    (error) => error?.code === "duplicate_artifact_identity",
  );
});

test("unsealed project bundles cannot enter analysis", async (context) => {
  const { temporary, project } = await fixture();
  context.after(() => rm(temporary, { recursive: true, force: true }));
  const manifestPath = path.join(project, ".game-debug", "evidence", "baseline-material-shift", "manifest.json");
  const manifest = JSON.parse(await readFile(manifestPath, "utf8"));
  delete manifest.bundle_seal;
  await writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
  await assert.rejects(() => loadBundle(project, "baseline-material-shift"), /no bundle_seal/);
});

test("symlinked project config is refused", async (context) => {
  const temporary = await mkdtemp(path.join(os.tmpdir(), "game-debug-config-test-"));
  context.after(() => rm(temporary, { recursive: true, force: true }));
  const project = path.join(temporary, "project");
  await mkdir(path.join(project, ".game-debug", "evidence"), { recursive: true });
  const outside = path.join(temporary, "outside.json");
  await writeFile(
    outside,
    `${JSON.stringify({ schema: "org.gamedebug.project.v1", project_id: "project", evidence_root: ".game-debug/evidence", frame_budget_ms: 16.667 })}\n`,
  );
  await symlink(outside, path.join(project, ".game-debug", "config.json"));
  await assert.rejects(() => loadProject(project), /Symbolic links are not accepted/);
});
