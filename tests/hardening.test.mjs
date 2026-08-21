import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, mkdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { runCli } from "../src/cli.mjs";
import { compareTensors } from "../src/compare.mjs";
import { DEFAULT_LIMITS } from "../src/constants.mjs";
import { createDemoProject } from "../src/demo.mjs";
import { computeBundleSeal, validateBundle, validateManifestStructure } from "../src/evidence.mjs";
import { sha256 } from "../src/fs-guard.mjs";
import { validateTrace } from "../src/performance.mjs";
import { loadProject } from "../src/project.mjs";
import { generateReport } from "../src/report.mjs";
import { GameDebugService } from "../src/service.mjs";

const productRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

async function demoFixture(context, prefix = "game-debug-hardening-") {
  const temporary = await mkdtemp(path.join(os.tmpdir(), prefix));
  const project = path.join(temporary, "demo");
  await createDemoProject(project);
  context.after(() => rm(temporary, { recursive: true, force: true }));
  return { temporary, project };
}

async function rewriteManifest(project, bundleId, mutate) {
  const manifestPath = path.join(project, ".game-debug", "evidence", bundleId, "manifest.json");
  const manifest = JSON.parse(await readFile(manifestPath, "utf8"));
  await mutate(manifest, path.dirname(manifestPath));
  manifest.bundle_seal = computeBundleSeal(manifest);
  await writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
}

test("a symlinked .game-debug ancestor cannot move the evidence authority outside the project", async (context) => {
  const temporary = await mkdtemp(path.join(os.tmpdir(), "game-debug-ancestor-symlink-"));
  context.after(() => rm(temporary, { recursive: true, force: true }));
  const external = path.join(temporary, "external");
  const project = path.join(temporary, "project");
  await createDemoProject(external);
  await mkdir(project);
  await symlink(path.join(external, ".game-debug"), path.join(project, ".game-debug"));
  await assert.rejects(() => loadProject(project), /regular directory, not a symbolic link/);
});

test("demo --force refuses a forged demo config without the ownership marker", async (context) => {
  const temporary = await mkdtemp(path.join(os.tmpdir(), "game-debug-forged-demo-"));
  context.after(() => rm(temporary, { recursive: true, force: true }));
  const project = path.join(temporary, "project");
  await mkdir(path.join(project, ".game-debug", "evidence"), { recursive: true });
  await writeFile(
    path.join(project, ".game-debug", "config.json"),
    `${JSON.stringify({
      schema: "org.gamedebug.project.v1",
      project_id: "game-debug-demo",
      evidence_root: ".game-debug/evidence",
      frame_budget_ms: 16.667,
    })}\n`,
  );
  const valuable = path.join(project, "valuable.txt");
  await writeFile(valuable, "keep me\n");
  await assert.rejects(() => createDemoProject(project, { force: true }), /ownership marker/);
  assert.equal(await readFile(valuable, "utf8"), "keep me\n");
});

test("demo --force replaces only validated owned bundles and preserves unrelated files", async (context) => {
  const { project } = await demoFixture(context, "game-debug-safe-force-");
  const valuable = path.join(project, "valuable.txt");
  const localNote = path.join(project, ".game-debug", "local-note.txt");
  await writeFile(valuable, "project data\n");
  await writeFile(localNote, "local data\n");
  await createDemoProject(project, { force: true });
  assert.equal(await readFile(valuable, "utf8"), "project data\n");
  assert.equal(await readFile(localNote, "utf8"), "local data\n");
  assert.equal((await validateBundle(project, "baseline-material-shift")).valid, true);
});

test("demo --force refuses unsealed extra files inside an owned bundle", async (context) => {
  const { project } = await demoFixture(context, "game-debug-force-extra-");
  const valuable = path.join(
    project,
    ".game-debug",
    "evidence",
    "baseline-material-shift",
    "valuable.txt",
  );
  await writeFile(valuable, "do not remove\n");
  await assert.rejects(() => createDemoProject(project, { force: true }), /outside its sealed manifest/);
  assert.equal(await readFile(valuable, "utf8"), "do not remove\n");
});

test("decoded buffer dimensions must join the containing bundle identity", async (context) => {
  const { project } = await demoFixture(context, "game-debug-dimension-join-");
  await rewriteManifest(project, "baseline-material-shift", async (manifest) => {
    manifest.identity.width = 1920;
    manifest.identity.height = 1080;
  });
  const service = await GameDebugService.open(project);
  await assert.rejects(
    () => service.inspectBuffer("baseline-material-shift", "beauty"),
    /Decoded buffer dimensions do not match bundle identity/,
  );
});

test("trace identity must join the containing bundle before performance analysis", async (context) => {
  const { project } = await demoFixture(context, "game-debug-trace-join-");
  await rewriteManifest(project, "baseline-material-shift", async (manifest, bundleRoot) => {
    const tracePath = path.join(bundleRoot, manifest.trace.path);
    const trace = JSON.parse(await readFile(tracePath, "utf8"));
    trace.identity.width = 32;
    const bytes = Buffer.from(`${JSON.stringify(trace, null, 2)}\n`);
    await writeFile(tracePath, bytes);
    manifest.trace.sha256 = sha256(bytes);
  });
  const service = await GameDebugService.open(project);
  await assert.rejects(
    () => service.analyzeTrace("baseline-material-shift"),
    /Trace identity does not match its containing bundle/,
  );
});

test("every analysis path refuses a stale manifest seal before trusting updated artifact hashes", async (context) => {
  const { temporary, project } = await demoFixture(context, "game-debug-stale-seal-");
  const baselineBeauty = await readFile(
    path.join(project, ".game-debug", "evidence", "baseline-material-shift", "buffers", "beauty.png"),
  );
  const candidateRoot = path.join(project, ".game-debug", "evidence", "candidate-material-shift");
  await writeFile(path.join(candidateRoot, "buffers", "beauty.png"), baselineBeauty);
  const manifestPath = path.join(candidateRoot, "manifest.json");
  const manifest = JSON.parse(await readFile(manifestPath, "utf8"));
  manifest.buffers.find((entry) => entry.semantic === "beauty").sha256 = sha256(baselineBeauty);
  await writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
  const service = await GameDebugService.open(project);
  const actions = [
    () => service.inspectBuffer("candidate-material-shift", "beauty"),
    () =>
      service.compareBuffers({
        baseline_bundle_id: "baseline-material-shift",
        candidate_bundle_id: "candidate-material-shift",
        semantic: "beauty",
      }),
    () =>
      service.diagnoseVisual({
        baseline_bundle_id: "baseline-material-shift",
        candidate_bundle_id: "candidate-material-shift",
        symptom: "wrong_material",
      }),
    () => service.analyzeTrace("candidate-material-shift"),
    () => service.listBundles({}),
    () => service.getProjectStatus(),
    () => validateBundle(project, "candidate-material-shift"),
    () =>
      generateReport(service, {
        baselineBundleId: "baseline-material-shift",
        candidateBundleId: "candidate-material-shift",
        symptom: "wrong_material",
        outputPath: path.join(temporary, "must-not-exist.html"),
      }),
  ];
  for (const action of actions) {
    await assert.rejects(action, (error) => error?.code === "bundle_seal_mismatch");
  }
});

test("proof receipts cannot alias a primary artifact role", () => {
  const manifest = {
    schema: "org.gamedebug.frame_bundle.v1",
    bundle_id: "alias",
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
    buffers: [{ semantic: "beauty", path: "same.png" }],
    evidence: { pixel_readback: { status: "passed", receipt: "same.png" } },
  };
  assert.throws(() => validateManifestStructure(manifest), /aliases another evidence role/);
});

test("non-finite mismatches invalidate aggregate metrics and remain counted", () => {
  const common = {
    semantic: "depth",
    kind: "scalar",
    format: "npy",
    dtype: "<f4",
    width: 2,
    height: 1,
    channels: 1,
    maxValue: 1,
    sha256: "a".repeat(64),
  };
  const result = compareTensors(
    { ...common, path: "a.npy", data: Float32Array.from([0, 2]) },
    { ...common, path: "b.npy", data: Float32Array.from([0.25, Infinity]) },
  );
  assert.equal(result.verdict, "divergent");
  assert.equal(result.metrics_valid, false);
  assert.equal(result.non_finite.mismatches, 1);
  assert.equal(result.mae, null);
  assert.equal(result.rmse, null);
  assert.equal(result.maximum_absolute_error, null);
  assert.equal(result.maximum_finite_absolute_error, 0.25);
  assert.equal(result.psnr_db, null);
  assert.equal(result.local_ssim, null);
});

test("color comparisons require one explicit matching color space", () => {
  const common = {
    semantic: "beauty",
    kind: "color",
    format: "png",
    dtype: "u8",
    width: 1,
    height: 1,
    channels: 4,
    maxValue: 255,
    encoding: null,
    sha256: "a".repeat(64),
    data: Uint8Array.from([128, 64, 32, 255]),
  };
  assert.throws(
    () => compareTensors({ ...common, path: "a.png", colorSpace: "srgb" }, { ...common, path: "b.png", colorSpace: "linear-srgb" }),
    /same declared color_space/,
  );
  assert.throws(
    () => compareTensors({ ...common, path: "a.png", colorSpace: "srgb" }, { ...common, path: "b.png", colorSpace: null }),
    /explicit color_space/,
  );
  const result = compareTensors(
    { ...common, path: "a.png", colorSpace: "srgb" },
    { ...common, path: "b.png", colorSpace: "srgb" },
  );
  assert.equal(result.comparison_metadata.color_space, "srgb");
  assert.equal(result.verdict, "equivalent_within_threshold");
});

test("trace structure and pre-parse bytes obey independent hard ceilings", async (context) => {
  const base = {
    schema: "org.gamedebug.frame_trace.v1",
    trace_id: "bounded",
    identity: {
      hardware_id: "device",
      backend: "api",
      workload_id: "scene",
      width: 1,
      height: 1,
      render_scale: 1,
      settings_hash: "settings",
    },
    frames: [
      { frame_index: 0, frame_ms: 1, passes: [{ name: "a", gpu_ms: 0.5 }] },
      { frame_index: 1, frame_ms: 1, passes: [{ name: "b", gpu_ms: 0.5 }] },
    ],
  };
  const tight = {
    ...DEFAULT_LIMITS,
    maxTraceFrames: 2,
    maxPassesPerFrame: 1,
    maxTotalPasses: 2,
    maxTraceStringLength: 16,
  };
  assert.equal(validateTrace(structuredClone(base), tight).frames.length, 2);
  assert.throws(() => validateTrace({ ...structuredClone(base), frames: [...base.frames, { frame_index: 2, frame_ms: 1 }] }, tight), /frame limit/);
  const tooManyPerFrame = structuredClone(base);
  tooManyPerFrame.frames[0].passes.push({ name: "c", gpu_ms: 0.1 });
  assert.throws(() => validateTrace(tooManyPerFrame, tight), /per-frame limit/);
  assert.throws(() => validateTrace(structuredClone(base), { ...tight, maxTotalPasses: 1 }), /total-pass limit/);
  const longName = structuredClone(base);
  longName.frames[0].passes[0].name = "x".repeat(17);
  assert.throws(() => validateTrace(longName, tight), /no longer than 16/);

  const { project } = await demoFixture(context, "game-debug-trace-byte-limit-");
  const configPath = path.join(project, ".game-debug", "config.json");
  const config = JSON.parse(await readFile(configPath, "utf8"));
  config.limits.maxTraceBytes = 64;
  await writeFile(configPath, `${JSON.stringify(config, null, 2)}\n`);
  const service = await GameDebugService.open(project);
  await assert.rejects(() => service.analyzeTrace("baseline-material-shift"), /exceeds the configured byte limit/);
});

test("CLI malformed options return structured JSON and exit one", async () => {
  let stdout = "";
  let stderr = "";
  const exitCode = await runCli(["status", "--project"], {
    stdout: { write: (chunk) => (stdout += chunk) },
    stderr: { write: (chunk) => (stderr += chunk) },
  });
  assert.equal(exitCode, 1);
  assert.equal(stdout, "");
  assert.equal(JSON.parse(stderr).error.code, "invalid_arguments");
  assert.match(JSON.parse(stderr).error.message, /--project requires a value/);
});

test("CLI rejects misspelled options and excess positionals before opening a project", async () => {
  for (const argv of [
    ["diagnose", "a", "b", "wrong_material", "--threshhold", "0.2"],
    ["status", "unexpected"],
  ]) {
    let stderr = "";
    const exitCode = await runCli(argv, {
      stdout: { write() {} },
      stderr: { write: (chunk) => (stderr += chunk) },
    });
    assert.equal(exitCode, 1);
    assert.equal(JSON.parse(stderr).error.code, "invalid_arguments");
  }
});

test("MCP executable refuses a missing --project value instead of falling back to cwd", () => {
  const result = spawnSync(process.execPath, [path.join(productRoot, "bin", "game-debug-mcp.mjs"), "--project"], {
    cwd: productRoot,
    encoding: "utf8",
  });
  assert.equal(result.status, 1);
  assert.equal(JSON.parse(result.stderr).error.code, "invalid_arguments");
  assert.match(JSON.parse(result.stderr).error.message, /Usage: game-debug-mcp/);
});

test("selected IDs require an explicit categorical or mask buffer", async (context) => {
  const { project } = await demoFixture(context, "game-debug-selected-ids-");
  const service = await GameDebugService.open(project);
  await assert.rejects(
    () =>
      service.compareBuffers({
        baseline_bundle_id: "baseline-material-shift",
        candidate_bundle_id: "candidate-material-shift",
        semantic: "beauty",
        selected_ids: [17],
      }),
    /selected_ids requires mask_semantic/,
  );
});

test("published schemas close the same identity, artifact, frame, and pass objects as runtime", async () => {
  const bundleSchema = JSON.parse(await readFile(path.join(productRoot, "schemas", "frame-bundle.schema.json"), "utf8"));
  const traceSchema = JSON.parse(await readFile(path.join(productRoot, "schemas", "frame-trace.schema.json"), "utf8"));
  assert.equal(bundleSchema.additionalProperties, false);
  assert.equal(bundleSchema.properties.identity.additionalProperties, false);
  assert.ok(bundleSchema.$defs.bufferArtifact.required.includes("semantic"));
  assert.equal(bundleSchema.$defs.bufferArtifact.additionalProperties, false);
  assert.equal(bundleSchema.properties.evidence.additionalProperties, false);
  assert.equal(traceSchema.additionalProperties, false);
  assert.ok(traceSchema.required.includes("identity"));
  assert.equal(traceSchema.properties.identity.additionalProperties, false);
  assert.equal(traceSchema.properties.frames.items.additionalProperties, false);
  assert.equal(traceSchema.properties.frames.items.properties.passes.items.additionalProperties, false);
  assert.equal(traceSchema.properties.frames.maxItems, DEFAULT_LIMITS.maxTraceFrames);
  assert.equal(
    traceSchema.properties.frames.items.properties.passes.maxItems,
    DEFAULT_LIMITS.maxPassesPerFrame,
  );
  const packageJson = JSON.parse(await readFile(path.join(productRoot, "package.json"), "utf8"));
  assert.ok(packageJson.files.includes("SECURITY.md"));
});
