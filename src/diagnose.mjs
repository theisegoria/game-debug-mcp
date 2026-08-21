import { WORKFLOWS } from "./constants.mjs";
import { analyzeTensor } from "./analyze.mjs";
import { compareTensors } from "./compare.mjs";
import { fail } from "./errors.mjs";
import { findBuffer, listBundles, loadBundle } from "./evidence.mjs";
import { loadBufferTensor } from "./tensor.mjs";

const VISUAL_IDENTITY_FIELDS = [
  "hardware_id",
  "workload_id",
  "frame_index",
  "backend",
  "width",
  "height",
  "render_scale",
  "camera_hash",
];

function remainingComparisonLimits(project, residentBytes, scope) {
  const remaining = project.limits.maxComparisonBytes - residentBytes;
  if (remaining <= 0) {
    fail("comparison_memory_limit", `Decoded ${scope} buffers reached the configured resident-byte limit`, {
      residentBytes,
      maxComparisonBytes: project.limits.maxComparisonBytes,
    });
  }
  return {
    ...project.limits,
    maxDecodedBytes: Math.min(project.limits.maxDecodedBytes, remaining),
  };
}

export function compareIdentity(baseline, candidate, fields = VISUAL_IDENTITY_FIELDS) {
  const mismatches = [];
  for (const field of fields) {
    if ((baseline[field] ?? null) !== (candidate[field] ?? null)) {
      mismatches.push({ field, baseline: baseline[field] ?? null, candidate: candidate[field] ?? null });
    }
  }
  return { compatible: mismatches.length === 0, checked_fields: fields, mismatches };
}

export function planCapture(symptom) {
  const semantics = WORKFLOWS[symptom];
  if (!semantics) fail("unknown_symptom", `Unknown symptom: ${symptom}`, { supported: Object.keys(WORKFLOWS) });
  return {
    symptom,
    ordered_observations: semantics.map((semantic, index) => ({
      order: index + 1,
      semantic,
      purpose:
        index === semantics.length - 1
          ? "Confirm the user-visible output divergence."
          : "Test the next upstream boundary in causal order.",
    })),
    capture_contract: [
      "Capture baseline and candidate at the same workload, frame, camera, backend, dimensions, and render scale.",
      "Give every artifact a stable semantic name and exact SHA-256 digest.",
      "Record submission, completion, readback, performance, and human review as separate evidence axes.",
      "Prefer the first missing observation in this list; it is the smallest capture that can narrow the cause.",
    ],
    execution: "This is a capture plan only. Game Debug MCP does not launch an engine or GPU workload.",
  };
}

export async function compareBundleBuffers(
  project,
  baselineBundleId,
  candidateBundleId,
  semantic,
  { threshold, maskSemantic, selectedIds, includeHeatmap = false } = {},
) {
  const [baseline, candidate] = await Promise.all([
    loadBundle(project, baselineBundleId),
    loadBundle(project, candidateBundleId),
  ]);
  const identity = compareIdentity(baseline.manifest.identity, candidate.manifest.identity);
  if (!identity.compatible) {
    fail("incompatible_visual_identity", "Bundles do not describe the same visual observation", identity);
  }
  const baselineTensor = await loadBufferTensor(
    baseline.bundleRoot,
    findBuffer(baseline.manifest, semantic),
    remainingComparisonLimits(baseline.project, 0, "comparison"),
    baseline.manifest.identity,
  );
  const candidateTensor = await loadBufferTensor(
    candidate.bundleRoot,
    findBuffer(candidate.manifest, semantic),
    remainingComparisonLimits(candidate.project, baselineTensor.data.byteLength, "comparison"),
    candidate.manifest.identity,
  );
  let residentBytes = baselineTensor.data.byteLength + candidateTensor.data.byteLength;
  let mask;
  if (maskSemantic) {
    mask = await loadBufferTensor(
      candidate.bundleRoot,
      findBuffer(candidate.manifest, maskSemantic),
      remainingComparisonLimits(candidate.project, residentBytes, "comparison"),
      candidate.manifest.identity,
    );
    if (!["mask", "categorical"].includes(mask.kind)) {
      fail("invalid_comparison_mask", "Comparison masks must use mask or categorical semantics");
    }
    residentBytes += mask.data.byteLength;
  } else if (selectedIds?.length) {
    fail("selected_ids_without_mask", "selected_ids requires mask_semantic");
  }
  if (residentBytes > baseline.project.limits.maxComparisonBytes) {
    fail("comparison_memory_limit", "Decoded comparison buffers exceed the configured resident-byte limit", {
      residentBytes,
      maxComparisonBytes: baseline.project.limits.maxComparisonBytes,
    });
  }
  return {
    identity,
    comparison: compareTensors(baselineTensor, candidateTensor, {
      threshold,
      mask,
      selectedIds,
      includeHeatmap,
    }),
  };
}

export async function diagnoseVisual(project, { baselineBundleId, candidateBundleId, symptom, threshold } = {}) {
  const workflow = WORKFLOWS[symptom];
  if (!workflow) fail("unknown_symptom", `Unknown symptom: ${symptom}`, { supported: Object.keys(WORKFLOWS) });
  const [baseline, candidate] = await Promise.all([
    loadBundle(project, baselineBundleId),
    loadBundle(project, candidateBundleId),
  ]);
  if (baseline.manifest.suite_id !== candidate.manifest.suite_id || baseline.manifest.case_id !== candidate.manifest.case_id) {
    fail("case_mismatch", "Diagnosis requires matching suite_id and case_id", {
      baseline: { suite_id: baseline.manifest.suite_id, case_id: baseline.manifest.case_id },
      candidate: { suite_id: candidate.manifest.suite_id, case_id: candidate.manifest.case_id },
    });
  }
  const identity = compareIdentity(baseline.manifest.identity, candidate.manifest.identity);
  if (!identity.compatible) fail("incompatible_visual_identity", "Bundles are not comparable", identity);
  const steps = [];
  let firstDivergence = null;
  let missingBeforeDivergence = false;
  for (const semantic of workflow) {
    const baselineEntry = baseline.manifest.buffers.find((entry) => entry.semantic === semantic);
    const candidateEntry = candidate.manifest.buffers.find((entry) => entry.semantic === semantic);
    if (!baselineEntry || !candidateEntry) {
      const step = {
        semantic,
        verdict: "missing_observation",
        baseline_present: Boolean(baselineEntry),
        candidate_present: Boolean(candidateEntry),
      };
      if (!firstDivergence) missingBeforeDivergence = true;
      steps.push(step);
      continue;
    }
    const baselineTensor = await loadBufferTensor(
      baseline.bundleRoot,
      baselineEntry,
      remainingComparisonLimits(baseline.project, 0, "diagnosis"),
      baseline.manifest.identity,
    );
    const candidateTensor = await loadBufferTensor(
      candidate.bundleRoot,
      candidateEntry,
      remainingComparisonLimits(candidate.project, baselineTensor.data.byteLength, "diagnosis"),
      candidate.manifest.identity,
    );
    const residentBytes = baselineTensor.data.byteLength + candidateTensor.data.byteLength;
    if (residentBytes > baseline.project.limits.maxComparisonBytes) {
      fail("comparison_memory_limit", "Decoded diagnosis buffers exceed the configured resident-byte limit", {
        semantic,
        residentBytes,
        maxComparisonBytes: baseline.project.limits.maxComparisonBytes,
      });
    }
    const comparison = compareTensors(baselineTensor, candidateTensor, { threshold });
    const candidateAnalysis = analyzeTensor(candidateTensor, { limits: candidate.project.limits });
    const step = {
      semantic,
      verdict: comparison.verdict,
      differing_pixel_fraction: comparison.differing_pixel_fraction,
      first_divergence: comparison.first_divergence,
      candidate_findings: candidateAnalysis.findings,
    };
    steps.push(step);
    if (!firstDivergence && comparison.verdict === "divergent") {
      firstDivergence = {
        semantic,
        workflow_position: steps.length,
        pixel: comparison.first_divergence,
      };
    }
  }
  const firstMissing = steps.find((step) => step.verdict === "missing_observation");
  const firstDivergenceIndex = firstDivergence ? firstDivergence.workflow_position - 1 : steps.length;
  const firstMissingBeforeDivergence = steps
    .slice(0, firstDivergenceIndex)
    .find((step) => step.verdict === "missing_observation");
  const nextObservation = firstDivergence ? firstMissingBeforeDivergence?.semantic ?? null : firstMissing?.semantic ?? null;
  return {
    symptom,
    baseline_bundle_id: baselineBundleId,
    candidate_bundle_id: candidateBundleId,
    identity,
    workflow: workflow,
    steps,
    first_divergence: firstDivergence,
    confidence:
      firstDivergence && !missingBeforeDivergence
        ? "bounded_first_divergence"
        : firstDivergence
          ? "divergence_observed_but_earlier_evidence_missing"
          : firstMissing
            ? "inconclusive_missing_evidence"
            : "no_divergence_within_threshold",
    next_observation: nextObservation,
    remaining_missing_observations: steps
      .filter((step) => step.verdict === "missing_observation")
      .map((step) => step.semantic),
    conclusion: firstDivergence
      ? `The earliest observed divergence in this causal workflow is ${firstDivergence.semantic}.`
      : firstMissing
        ? `No first divergence can be bounded until ${firstMissing.semantic} is captured for both sets.`
        : "No captured buffer diverges beyond the selected threshold.",
    proof_boundary: "This diagnosis localizes saved artifacts. It does not prove how those bytes were produced or that a human accepts the result.",
  };
}

export async function triageSuite(
  project,
  { suiteId, baselineSet = "baseline", candidateSet = "candidate", symptom, threshold } = {},
) {
  const bundles = await listBundles(project, { suite_id: suiteId });
  const cases = new Map();
  for (const bundle of bundles) {
    const entry = cases.get(bundle.case_id) ?? { baselines: [], candidates: [] };
    if (bundle.set_id === baselineSet) entry.baselines.push(bundle.bundle_id);
    if (bundle.set_id === candidateSet) entry.candidates.push(bundle.bundle_id);
    cases.set(bundle.case_id, entry);
  }
  const results = [];
  for (const [caseId, pair] of [...cases.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    if (pair.baselines.length !== 1 || pair.candidates.length !== 1) {
      results.push({
        case_id: caseId,
        verdict: pair.baselines.length > 1 || pair.candidates.length > 1 ? "ambiguous_pair" : "unpaired",
        baseline_bundle_ids: pair.baselines,
        candidate_bundle_ids: pair.candidates,
      });
      continue;
    }
    const baseline = pair.baselines[0];
    const candidate = pair.candidates[0];
    const diagnosis = await diagnoseVisual(project, {
      baselineBundleId: baseline,
      candidateBundleId: candidate,
      symptom,
      threshold,
    });
    results.push({
      case_id: caseId,
      baseline_bundle_id: baseline,
      candidate_bundle_id: candidate,
      verdict: diagnosis.confidence,
      first_divergence: diagnosis.first_divergence,
      next_observation: diagnosis.next_observation,
    });
  }
  return {
    suite_id: suiteId,
    baseline_set: baselineSet,
    candidate_set: candidateSet,
    symptom,
    cases: results,
    totals: {
      cases: results.length,
      paired: results.filter((result) => !["unpaired", "ambiguous_pair"].includes(result.verdict)).length,
      divergent: results.filter((result) => result.first_divergence).length,
      unpaired: results.filter((result) => result.verdict === "unpaired").length,
      ambiguous: results.filter((result) => result.verdict === "ambiguous_pair").length,
    },
  };
}
