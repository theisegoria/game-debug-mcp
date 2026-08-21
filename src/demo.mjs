import { lstat, readdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";

import { BUNDLE_SCHEMA, PROOF_AXES, TRACE_SCHEMA } from "./constants.mjs";
import { fail } from "./errors.mjs";
import { artifactEntries, loadBundle, validateBundle, writeSealedBundle } from "./evidence.mjs";
import { readRegularFileContained } from "./fs-guard.mjs";
import { encodeNpy } from "./npy.mjs";
import { encodeRgbaPng } from "./png.mjs";
import { initProject, loadProject } from "./project.mjs";

const WIDTH = 64;
const HEIGHT = 64;
const DEMO_BUNDLE_CONTRACTS = Object.freeze({
  "baseline-material-shift": { setId: "baseline", caseId: "material-shift", trace: true },
  "candidate-material-shift": { setId: "candidate", caseId: "material-shift", trace: true },
  "baseline-missing-geometry": { setId: "baseline", caseId: "missing-geometry", trace: false },
  "candidate-missing-geometry": { setId: "candidate", caseId: "missing-geometry", trace: false },
});
const DEMO_BUNDLES = Object.freeze(Object.keys(DEMO_BUNDLE_CONTRACTS));
const DEMO_MARKER = "demo-marker.json";
const SEMANTICS_BY_CASE = Object.freeze({
  "material-shift": ["material_id", "residency", "albedo", "normal", "roughness", "ao", "beauty"],
  "missing-geometry": ["coverage", "object_id", "lod", "beauty"],
});

function emptyAxes() {
  return Object.fromEntries(PROOF_AXES.map((axis) => [axis, { status: "unproven" }]));
}

function insideObject(x, y) {
  const dx = x - 32;
  const dy = y - 32;
  return dx * dx + dy * dy <= 18 * 18;
}

function makeScene({ materialShift = false, missingGeometry = false } = {}) {
  const pixels = WIDTH * HEIGHT;
  const coverage = new Uint8Array(pixels);
  const objectId = new Uint32Array(pixels);
  const materialId = new Uint32Array(pixels);
  const residency = new Uint32Array(pixels);
  const lod = new Uint32Array(pixels);
  const roughness = new Float32Array(pixels);
  const ao = new Float32Array(pixels);
  const beauty = Buffer.alloc(pixels * 4);
  const albedo = Buffer.alloc(pixels * 4);
  const normal = Buffer.alloc(pixels * 4);
  for (let y = 0; y < HEIGHT; y += 1) {
    for (let x = 0; x < WIDTH; x += 1) {
      const pixel = y * WIDTH + x;
      const object = insideObject(x, y) && !missingGeometry;
      coverage[pixel] = object ? 1 : 0;
      objectId[pixel] = object ? 17 : 0;
      materialId[pixel] = object ? 3 : 0;
      residency[pixel] = object ? 1 : 0;
      lod[pixel] = object ? 2 : 0;
      roughness[pixel] = object ? 0.38 : 1;
      ao[pixel] = object ? 0.82 : 1;
      const base = object ? (materialShift ? [185, 64, 184] : [52, 168, 92]) : [14, 18, 26];
      const light = object ? 0.55 + 0.45 * (1 - y / HEIGHT) : 0.75 + 0.25 * (x / WIDTH);
      const target = pixel * 4;
      for (let channel = 0; channel < 3; channel += 1) {
        albedo[target + channel] = base[channel];
        beauty[target + channel] = Math.round(base[channel] * light);
      }
      albedo[target + 3] = 255;
      beauty[target + 3] = 255;
      normal[target] = object ? 128 + Math.round((x - 32) * 2) : 128;
      normal[target + 1] = object ? 128 + Math.round((y - 32) * 2) : 128;
      normal[target + 2] = 250;
      normal[target + 3] = 255;
    }
  }
  return {
    beauty: encodeRgbaPng(WIDTH, HEIGHT, beauty),
    coverage: encodeNpy([HEIGHT, WIDTH], coverage, "|u1"),
    object_id: encodeNpy([HEIGHT, WIDTH], objectId, "<u4"),
    material_id: encodeNpy([HEIGHT, WIDTH], materialId, "<u4"),
    residency: encodeNpy([HEIGHT, WIDTH], residency, "<u4"),
    lod: encodeNpy([HEIGHT, WIDTH], lod, "<u4"),
    albedo: encodeRgbaPng(WIDTH, HEIGHT, albedo),
    normal: encodeRgbaPng(WIDTH, HEIGHT, normal),
    roughness: encodeNpy([HEIGHT, WIDTH], roughness, "<f4"),
    ao: encodeNpy([HEIGHT, WIDTH], ao, "<f4"),
  };
}

function trace(sourceRevision, slower = false) {
  const base = slower ? 14.2 : 11.1;
  return {
    schema: TRACE_SCHEMA,
    trace_id: `${sourceRevision}-trace`,
    identity: {
      hardware_id: "synthetic-fixture",
      backend: "fixture",
      workload_id: "material-shift",
      width: WIDTH,
      height: HEIGHT,
      render_scale: 1,
      settings_hash: "demo-settings-v1",
    },
    frames: Array.from({ length: 12 }, (_, index) => ({
      frame_index: index,
      frame_ms: Number((base + ((index % 4) - 1.5) * 0.18).toFixed(3)),
      passes: [
        { name: "geometry", gpu_ms: Number(((slower ? 5.7 : 4.1) + (index % 2) * 0.08).toFixed(3)) },
        { name: "lighting", gpu_ms: Number(((slower ? 4.4 : 3.5) + (index % 3) * 0.05).toFixed(3)) },
        { name: "post", gpu_ms: 1.2 },
      ],
    })),
  };
}

function bufferEntry(semantic, extension, kind = undefined) {
  return {
    semantic,
    path: `buffers/${semantic}.${extension}`,
    ...(kind ? { kind } : {}),
    ...(semantic === "beauty" || semantic === "albedo" ? { color_space: "srgb" } : {}),
  };
}

function manifest({ bundleId, setId, caseId, sourceRevision, semantics, includeTrace = false }) {
  return {
    schema: BUNDLE_SCHEMA,
    bundle_id: bundleId,
    suite_id: "visual-debug-demo",
    set_id: setId,
    case_id: caseId,
    created_at: "2026-01-01T00:00:00.000Z",
    producer: { name: "game-debug-demo", version: "0.1.0", mode: "synthetic_fixture" },
    identity: {
      source_revision: sourceRevision,
      workload_id: caseId,
      frame_index: caseId === "material-shift" ? 120 : 240,
      backend: "fixture",
      hardware_id: "synthetic-fixture",
      width: WIDTH,
      height: HEIGHT,
      render_scale: 1,
      settings_hash: "demo-settings-v1",
      camera_hash: `${caseId}-camera-v1`,
    },
    buffers: semantics.map((semantic) =>
      bufferEntry(
        semantic,
        ["beauty", "albedo", "normal"].includes(semantic) ? "png" : "npy",
      ),
    ),
    ...(includeTrace ? { trace: { path: "trace.json", schema: TRACE_SCHEMA } } : {}),
    evidence: emptyAxes(),
    notes: "Synthetic fixture bytes. No engine, GPU, performance hardware, or human-review claim is made.",
  };
}

async function removeExistingDemo(root, force) {
  const exists = await lstat(root).then(
    () => true,
    () => false,
  );
  if (!exists) return;
  if (!force) fail("demo_exists", `Demo path already exists: ${root}`);
  let project;
  try {
    project = await loadProject(root);
  } catch {
    fail("unsafe_force", "Refusing to replace a directory that is not an existing Game Debug demo");
  }
  if (project.config.project_id !== "game-debug-demo") {
    fail("unsafe_force", "Refusing to replace a project not marked game-debug-demo");
  }
  let marker;
  try {
    const artifact = await readRegularFileContained(path.join(project.root, ".game-debug"), DEMO_MARKER, {
      maxBytes: 64 * 1024,
      field: "demo_marker",
    });
    marker = JSON.parse(artifact.bytes.toString("utf8"));
  } catch {
    fail("unsafe_force", "Refusing to replace a demo without its dedicated ownership marker");
  }
  if (
    marker.schema !== "org.gamedebug.demo_marker.v1" ||
    marker.project_id !== "game-debug-demo" ||
    !Array.isArray(marker.owned_bundle_ids) ||
    marker.owned_bundle_ids.length !== DEMO_BUNDLES.length ||
    !DEMO_BUNDLES.every((bundleId) => marker.owned_bundle_ids.includes(bundleId))
  ) {
    fail("unsafe_force", "Demo ownership marker is invalid or names unexpected paths");
  }
  const removable = [];
  for (const bundleId of DEMO_BUNDLES) {
    const ownedBundle = path.join(project.evidenceRoot, bundleId);
    const info = await lstat(ownedBundle).catch(() => null);
    if (!info) continue;
    if (!info.isDirectory() || info.isSymbolicLink()) {
      fail("unsafe_force", `Owned demo bundle path is not a regular directory: ${bundleId}`);
    }
    const bundle = await loadBundle(project, bundleId);
    const contract = DEMO_BUNDLE_CONTRACTS[bundleId];
    const expectedSemantics = SEMANTICS_BY_CASE[contract.caseId];
    const actualSemantics = bundle.manifest.buffers.map((entry) => entry.semantic);
    if (
      bundle.manifest.suite_id !== "visual-debug-demo" ||
      bundle.manifest.set_id !== contract.setId ||
      bundle.manifest.case_id !== contract.caseId ||
      bundle.manifest.producer?.name !== "game-debug-demo" ||
      bundle.manifest.producer?.mode !== "synthetic_fixture" ||
      Boolean(bundle.manifest.trace) !== contract.trace ||
      actualSemantics.length !== expectedSemantics.length ||
      !expectedSemantics.every((semantic) => actualSemantics.includes(semantic))
    ) {
      fail("unsafe_force", `Owned demo bundle does not match the built-in fixture contract: ${bundleId}`);
    }
    await validateBundle(project, bundleId);
    const expectedFiles = new Set(["manifest.json", ...artifactEntries(bundle.manifest).map((entry) => entry.path)]);
    const actualFiles = new Set();
    const inspectDirectory = async (directory, relative = "") => {
      for (const entry of await readdir(directory, { withFileTypes: true })) {
        const childRelative = relative ? `${relative}/${entry.name}` : entry.name;
        if (entry.isSymbolicLink()) fail("unsafe_force", `Owned demo bundle contains a symbolic link: ${childRelative}`);
        if (entry.isDirectory()) await inspectDirectory(path.join(directory, entry.name), childRelative);
        else if (entry.isFile()) actualFiles.add(childRelative);
        else fail("unsafe_force", `Owned demo bundle contains a non-regular entry: ${childRelative}`);
      }
    };
    await inspectDirectory(ownedBundle);
    if (
      actualFiles.size !== expectedFiles.size ||
      [...actualFiles].some((relative) => !expectedFiles.has(relative))
    ) {
      fail("unsafe_force", `Owned demo bundle contains files outside its sealed manifest: ${bundleId}`);
    }
    removable.push(ownedBundle);
  }
  for (const ownedBundle of removable) await rm(ownedBundle, { recursive: true });
}

export async function createDemoProject(projectRoot, { force = false } = {}) {
  const root = path.resolve(projectRoot);
  if (root === path.parse(root).root) fail("unsafe_demo_path", "Refusing to create a demo at a filesystem root");
  await removeExistingDemo(root, force);
  await initProject(root, { projectId: "game-debug-demo", force });
  const definitions = [
    { bundleId: "baseline-material-shift", setId: "baseline", caseId: "material-shift", revision: "baseline-revision", scene: makeScene(), trace: trace("baseline-revision") },
    { bundleId: "candidate-material-shift", setId: "candidate", caseId: "material-shift", revision: "candidate-revision", scene: makeScene({ materialShift: true }), trace: trace("candidate-revision", true) },
    { bundleId: "baseline-missing-geometry", setId: "baseline", caseId: "missing-geometry", revision: "baseline-revision", scene: makeScene() },
    { bundleId: "candidate-missing-geometry", setId: "candidate", caseId: "missing-geometry", revision: "candidate-revision", scene: makeScene({ missingGeometry: true }) },
  ];
  const bundles = [];
  for (const definition of definitions) {
    const semantics = SEMANTICS_BY_CASE[definition.caseId];
    const bundleManifest = manifest({
      bundleId: definition.bundleId,
      setId: definition.setId,
      caseId: definition.caseId,
      sourceRevision: definition.revision,
      semantics,
      includeTrace: Boolean(definition.trace),
    });
    const artifacts = Object.fromEntries(
      semantics.map((semantic) => [
        bundleManifest.buffers.find((entry) => entry.semantic === semantic).path,
        definition.scene[semantic],
      ]),
    );
    if (definition.trace) artifacts["trace.json"] = Buffer.from(`${JSON.stringify(definition.trace, null, 2)}\n`);
    const destination = path.join(root, ".game-debug", "evidence", definition.bundleId);
    const sealed = await writeSealedBundle(destination, bundleManifest, artifacts);
    bundles.push({ bundle_id: sealed.bundle_id, bundle_seal: sealed.bundle_seal });
  }
  await writeFile(
    path.join(root, ".game-debug", DEMO_MARKER),
    `${JSON.stringify({ schema: "org.gamedebug.demo_marker.v1", project_id: "game-debug-demo", owned_bundle_ids: DEMO_BUNDLES }, null, 2)}\n`,
  );
  const demoReadme = path.join(root, "README.md");
  const readmeExists = await lstat(demoReadme).then(
    () => true,
    () => false,
  );
  if (!readmeExists) {
    await writeFile(
      demoReadme,
      "# Game Debug MCP demo\n\nSynthetic, deterministic fixtures only. Try `game-debug diagnose baseline-material-shift candidate-material-shift wrong_material --project .`.\n",
      { flag: "wx" },
    );
  }
  return {
    project_root: root,
    bundles,
    suggested_commands: [
      `game-debug diagnose baseline-material-shift candidate-material-shift wrong_material --project ${root}`,
      `game-debug diagnose baseline-missing-geometry candidate-missing-geometry missing_geometry --project ${root}`,
      `game-debug compare-traces baseline-material-shift candidate-material-shift --project ${root}`,
    ],
    proof_boundary: "The demo is synthetic and executes no game or GPU workload.",
  };
}
