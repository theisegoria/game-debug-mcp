import { DEFAULT_LIMITS, TRACE_SCHEMA } from "./constants.mjs";
import { fail } from "./errors.mjs";

function round(value, digits = 4) {
  return Number.isFinite(value) ? Number(value.toFixed(digits)) : value;
}

function quantile(sorted, fraction) {
  if (!sorted.length) return null;
  const position = (sorted.length - 1) * fraction;
  const lower = Math.floor(position);
  const upper = Math.ceil(position);
  return lower === upper
    ? sorted[lower]
    : sorted[lower] * (upper - position) + sorted[upper] * (position - lower);
}

export const PERF_IDENTITY_FIELDS = Object.freeze([
  "hardware_id",
  "backend",
  "workload_id",
  "width",
  "height",
  "render_scale",
  "settings_hash",
]);

function requireBoundedTraceString(value, field, limits) {
  if (typeof value !== "string" || value.length === 0 || value.length > limits.maxTraceStringLength) {
    fail("invalid_trace", `${field} must be a non-empty string no longer than ${limits.maxTraceStringLength} characters`);
  }
}

export function validateTrace(trace, limits = DEFAULT_LIMITS) {
  limits = Object.fromEntries(
    ["maxTraceFrames", "maxPassesPerFrame", "maxTotalPasses", "maxTraceStringLength"].map((name) => [
      name,
      Math.min(
        DEFAULT_LIMITS[name],
        Number.isSafeInteger(limits?.[name]) && limits[name] > 0 ? limits[name] : DEFAULT_LIMITS[name],
      ),
    ]),
  );
  if (!trace || typeof trace !== "object" || trace.schema !== TRACE_SCHEMA) {
    fail("unsupported_trace_schema", `Trace must use ${TRACE_SCHEMA}`);
  }
  const allowedTraceFields = new Set(["schema", "trace_id", "identity", "frames"]);
  for (const field of Object.keys(trace)) {
    if (!allowedTraceFields.has(field)) fail("unknown_trace_field", `Unknown trace field: ${field}`);
  }
  if (!trace.identity || typeof trace.identity !== "object" || Array.isArray(trace.identity)) {
    fail("invalid_trace", "Trace identity is required");
  }
  if (trace.trace_id !== undefined) {
    requireBoundedTraceString(trace.trace_id, "trace_id", limits);
  }
  for (const field of Object.keys(trace.identity)) {
    if (!PERF_IDENTITY_FIELDS.includes(field)) fail("unknown_trace_identity_field", `Unknown trace identity field: ${field}`);
  }
  for (const field of ["hardware_id", "backend", "workload_id", "settings_hash"]) {
    requireBoundedTraceString(trace.identity[field], `identity.${field}`, limits);
  }
  for (const field of ["width", "height"]) {
    if (!Number.isSafeInteger(trace.identity[field]) || trace.identity[field] <= 0) {
      fail("invalid_trace_identity", `Trace identity ${field} must be a positive integer`);
    }
  }
  if (!Number.isFinite(trace.identity.render_scale) || trace.identity.render_scale <= 0) {
    fail("invalid_trace_identity", "Trace identity render_scale must be positive");
  }
  if (!Array.isArray(trace.frames) || trace.frames.length === 0) fail("invalid_trace", "Trace needs at least one frame");
  if (trace.frames.length > limits.maxTraceFrames) {
    fail("trace_too_large", "Trace exceeds the configured frame limit", {
      frames: trace.frames.length,
      maxTraceFrames: limits.maxTraceFrames,
    });
  }
  const frameIndices = new Set();
  let totalPasses = 0;
  for (const [index, frame] of trace.frames.entries()) {
    if (!frame || typeof frame !== "object" || Array.isArray(frame)) fail("invalid_trace", `frames[${index}] must be an object`);
    const allowedFrameFields = new Set(["frame_index", "frame_ms", "passes"]);
    for (const field of Object.keys(frame)) {
      if (!allowedFrameFields.has(field)) fail("unknown_trace_frame_field", `Unknown field on frames[${index}]: ${field}`);
    }
    if (!Number.isSafeInteger(frame.frame_index) || frame.frame_index < 0 || frameIndices.has(frame.frame_index)) {
      fail("invalid_trace", `frames[${index}].frame_index must be a unique non-negative integer`);
    }
    frameIndices.add(frame.frame_index);
    if (!Number.isFinite(frame.frame_ms) || frame.frame_ms < 0) {
      fail("invalid_trace", `frames[${index}].frame_ms must be finite and non-negative`);
    }
    if (frame.passes !== undefined && !Array.isArray(frame.passes)) fail("invalid_trace", `frames[${index}].passes must be an array`);
    if ((frame.passes?.length ?? 0) > limits.maxPassesPerFrame) {
      fail("trace_too_large", `frames[${index}].passes exceeds the configured per-frame limit`, {
        passes: frame.passes.length,
        maxPassesPerFrame: limits.maxPassesPerFrame,
      });
    }
    totalPasses += frame.passes?.length ?? 0;
    if (totalPasses > limits.maxTotalPasses) {
      fail("trace_too_large", "Trace exceeds the configured total-pass limit", {
        totalPasses,
        maxTotalPasses: limits.maxTotalPasses,
      });
    }
    for (const [passIndex, pass] of (frame.passes ?? []).entries()) {
      if (!pass || typeof pass !== "object" || Array.isArray(pass)) {
        fail("invalid_trace", `frames[${index}].passes[${passIndex}] must be an object`);
      }
      for (const field of Object.keys(pass)) {
        if (!["name", "gpu_ms"].includes(field)) {
          fail("unknown_trace_pass_field", `Unknown field on frames[${index}].passes[${passIndex}]: ${field}`);
        }
      }
      if (!Number.isFinite(pass.gpu_ms) || pass.gpu_ms < 0) {
        fail("invalid_trace", `frames[${index}].passes[${passIndex}] requires a name and non-negative gpu_ms`);
      }
      requireBoundedTraceString(pass.name, `frames[${index}].passes[${passIndex}].name`, limits);
    }
  }
  return trace;
}

export function analyzeTrace(trace, { frameBudgetMs = 16.667 } = {}) {
  validateTrace(trace);
  if (!Number.isFinite(frameBudgetMs) || frameBudgetMs <= 0) fail("invalid_frame_budget", "Frame budget must be positive");
  const times = trace.frames.map((frame) => frame.frame_ms).sort((a, b) => a - b);
  const passStats = new Map();
  for (const frame of trace.frames) {
    for (const pass of frame.passes ?? []) {
      const entry = passStats.get(pass.name) ?? { name: pass.name, total: 0, max: 0, samples: 0 };
      entry.total += pass.gpu_ms;
      entry.max = Math.max(entry.max, pass.gpu_ms);
      entry.samples += 1;
      passStats.set(pass.name, entry);
    }
  }
  const median = quantile(times, 0.5);
  return {
    trace_id: trace.trace_id ?? null,
    identity: trace.identity,
    samples: times.length,
    frame_budget_ms: frameBudgetMs,
    frame_ms: {
      min: round(times[0]),
      median: round(median),
      p95: round(quantile(times, 0.95)),
      p99: round(quantile(times, 0.99)),
      max: round(times.at(-1)),
      spread: round(times.at(-1) - times[0]),
    },
    budget: {
      breached_frames: times.filter((time) => time > frameBudgetMs).length,
      breached_fraction: round(times.filter((time) => time > frameBudgetMs).length / times.length),
      median_headroom_ms: round(frameBudgetMs - median),
    },
    top_gpu_passes: [...passStats.values()]
      .map((entry) => ({
        name: entry.name,
        samples: entry.samples,
        mean_gpu_ms: round(entry.total / entry.samples),
        max_gpu_ms: round(entry.max),
      }))
      .sort((a, b) => b.mean_gpu_ms - a.mean_gpu_ms || a.name.localeCompare(b.name))
      .slice(0, 20),
    proof_boundary: "Reported timings are measurements from the supplied trace. Hardware stability and workload equivalence are checked separately.",
  };
}

export function compareTraces(baseline, candidate, { frameBudgetMs = 16.667 } = {}) {
  const baselineAnalysis = analyzeTrace(baseline, { frameBudgetMs });
  const candidateAnalysis = analyzeTrace(candidate, { frameBudgetMs });
  const mismatches = PERF_IDENTITY_FIELDS.filter(
    (field) => (baseline.identity[field] ?? null) !== (candidate.identity[field] ?? null),
  ).map((field) => ({ field, baseline: baseline.identity[field] ?? null, candidate: candidate.identity[field] ?? null }));
  if (mismatches.length) {
    return {
      comparable: false,
      mismatches,
      verdict: "not_a_performance_result",
      reason: "Performance traces differ on one or more required identity fields.",
      baseline: baselineAnalysis,
      candidate: candidateAnalysis,
    };
  }
  const baselineMedian = baselineAnalysis.frame_ms.median;
  const candidateMedian = candidateAnalysis.frame_ms.median;
  const delta = candidateMedian - baselineMedian;
  return {
    comparable: true,
    checked_fields: PERF_IDENTITY_FIELDS,
    baseline: baselineAnalysis,
    candidate: candidateAnalysis,
    median_delta_ms: round(delta),
    median_delta_percent: round(baselineMedian ? (delta / baselineMedian) * 100 : 0),
    verdict: delta < 0 ? "candidate_faster" : delta > 0 ? "candidate_slower" : "equal_median",
    caveat:
      baseline.frames.length < 5 || candidate.frames.length < 5
        ? "Fewer than five samples in at least one trace; treat the delta as provisional."
        : null,
  };
}
