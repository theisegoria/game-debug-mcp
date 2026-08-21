import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { createDemoProject } from "../src/demo.mjs";
import { GameDebugService } from "../src/service.mjs";

async function withService(context) {
  const temporary = await mkdtemp(path.join(os.tmpdir(), "game-debug-diagnosis-test-"));
  const project = path.join(temporary, "demo");
  await createDemoProject(project);
  context.after(() => rm(temporary, { recursive: true, force: true }));
  return GameDebugService.open(project);
}

test("wrong-material workflow localizes the first divergence to albedo", async (context) => {
  const service = await withService(context);
  const result = await service.diagnoseVisual({
    baseline_bundle_id: "baseline-material-shift",
    candidate_bundle_id: "candidate-material-shift",
    symptom: "wrong_material",
  });
  assert.equal(result.first_divergence.semantic, "albedo");
  assert.equal(result.confidence, "bounded_first_divergence");
  assert.equal(result.steps.at(-1).semantic, "beauty");
});

test("missing-geometry workflow localizes the first divergence to coverage", async (context) => {
  const service = await withService(context);
  const result = await service.diagnoseVisual({
    baseline_bundle_id: "baseline-missing-geometry",
    candidate_bundle_id: "candidate-missing-geometry",
    symptom: "missing_geometry",
  });
  assert.equal(result.first_divergence.semantic, "coverage");
  assert.equal(result.steps[0].candidate_findings[0].code, "empty_mask");
});

test("buffer comparison returns exact first pixel and bounded heatmap", async (context) => {
  const service = await withService(context);
  const result = await service.compareBuffers({
    baseline_bundle_id: "baseline-material-shift",
    candidate_bundle_id: "candidate-material-shift",
    semantic: "beauty",
    include_heatmap: true,
  });
  assert.equal(result.comparison.verdict, "divergent");
  assert.deepEqual(
    { x: result.comparison.first_divergence.x, y: result.comparison.first_divergence.y },
    { x: 32, y: 14 },
  );
  assert.ok(result.comparison.heatmap_png.length > 100);
});

test("suite triage pairs both deterministic cases", async (context) => {
  const service = await withService(context);
  const result = await service.triageSuite({ suite_id: "visual-debug-demo", symptom: "wrong_material" });
  assert.equal(result.totals.cases, 2);
  assert.equal(result.totals.paired, 2);
});
