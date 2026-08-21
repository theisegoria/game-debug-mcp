import assert from "node:assert/strict";
import test from "node:test";

import { analyzeTrace, compareTraces } from "../src/performance.mjs";

function trace(frameTimes, hardware = "device-a") {
  return {
    schema: "org.gamedebug.frame_trace.v1",
    identity: {
      hardware_id: hardware,
      backend: "api",
      workload_id: "scene",
      width: 1920,
      height: 1080,
      render_scale: 1,
      settings_hash: "same",
    },
    frames: frameTimes.map((frame_ms, frame_index) => ({ frame_index, frame_ms })),
  };
}

test("trace analysis computes median and budget breaches", () => {
  const result = analyzeTrace(trace([10, 12, 14, 20, 30]), { frameBudgetMs: 16 });
  assert.equal(result.frame_ms.median, 14);
  assert.equal(result.budget.breached_frames, 2);
  assert.equal(result.samples, 5);
});

test("performance comparison refuses different hardware identity", () => {
  const result = compareTraces(trace([10, 11, 12], "device-a"), trace([7, 8, 9], "device-b"));
  assert.equal(result.comparable, false);
  assert.equal(result.verdict, "not_a_performance_result");
  assert.equal(result.mismatches[0].field, "hardware_id");
});

test("performance comparison reports a compatible median regression", () => {
  const result = compareTraces(trace([10, 11, 12, 11, 10]), trace([13, 14, 15, 14, 13]));
  assert.equal(result.comparable, true);
  assert.equal(result.verdict, "candidate_slower");
  assert.equal(result.median_delta_ms, 3);
});

test("trace analysis refuses missing comparison identity", () => {
  const incomplete = trace([10, 11, 12]);
  delete incomplete.identity.hardware_id;
  assert.throws(() => analyzeTrace(incomplete), /identity\.hardware_id/);
});

test("trace analysis rejects malformed passes instead of silently skipping them", () => {
  const malformed = trace([10, 11, 12]);
  malformed.frames[0].passes = [{ name: "lighting" }];
  assert.throws(() => analyzeTrace(malformed), /requires a name and non-negative gpu_ms/);
});

test("trace analysis rejects duplicate frame indices and unknown nested fields", () => {
  const duplicate = trace([10, 11]);
  duplicate.frames[1].frame_index = 0;
  assert.throws(() => analyzeTrace(duplicate), /unique non-negative integer/);
  const unknown = trace([10]);
  unknown.frames[0].unexpected = true;
  assert.throws(() => analyzeTrace(unknown), /Unknown field on frames/);
});
