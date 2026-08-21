import { analyzeTensor } from "./analyze.mjs";
import { BUFFER_CATALOG, PRODUCT_NAME, PRODUCT_VERSION, PROOF_AXES, WORKFLOWS } from "./constants.mjs";
import { compareBundleBuffers, diagnoseVisual, planCapture, triageSuite } from "./diagnose.mjs";
import { findBuffer, listBundles, loadBundle, validateBundle } from "./evidence.mjs";
import { fail } from "./errors.mjs";
import { readRegularFileContained, sha256 } from "./fs-guard.mjs";
import { analyzeTrace, compareTraces, PERF_IDENTITY_FIELDS, validateTrace } from "./performance.mjs";
import { tensorPreviewPng } from "./preview.mjs";
import { loadProject } from "./project.mjs";
import { loadBufferTensor } from "./tensor.mjs";

async function readTrace(bundle) {
  const entry = bundle.manifest.trace;
  if (!entry) fail("trace_not_found", `Bundle ${bundle.manifest.bundle_id} has no trace`);
  const artifact = await readRegularFileContained(bundle.bundleRoot, entry.path, {
    maxBytes: Math.min(bundle.project.limits.maxArtifactBytes, bundle.project.limits.maxTraceBytes),
    field: "trace",
  });
  const actual = sha256(artifact.bytes);
  if (!entry.sha256 || actual !== entry.sha256) {
    fail("hash_mismatch", "Trace hash does not match its manifest seal", { expected: entry.sha256, actual });
  }
  let trace;
  try {
    trace = JSON.parse(artifact.bytes.toString("utf8"));
  } catch (error) {
    fail("invalid_trace", "Trace artifact is not valid JSON", { cause: error.message });
  }
  validateTrace(trace, bundle.project.limits);
  const mismatches = PERF_IDENTITY_FIELDS.filter(
    (field) => (trace.identity[field] ?? null) !== (bundle.manifest.identity[field] ?? null),
  ).map((field) => ({
    field,
    manifest: bundle.manifest.identity[field] ?? null,
    trace: trace.identity[field] ?? null,
  }));
  if (mismatches.length) {
    fail("trace_bundle_identity_mismatch", "Trace identity does not match its containing bundle", {
      bundle_id: bundle.manifest.bundle_id,
      mismatches,
    });
  }
  return { trace, identityJoin: { compatible: true, checked_fields: PERF_IDENTITY_FIELDS } };
}

export class GameDebugService {
  constructor(project) {
    this.project = project;
  }

  static async open(projectRoot) {
    return new GameDebugService(await loadProject(projectRoot));
  }

  async getProjectStatus() {
    const bundles = await listBundles(this.project);
    const declared = Object.fromEntries(PROOF_AXES.map((axis) => [axis, {}]));
    for (const bundle of bundles) {
      for (const [axis, status] of Object.entries(bundle.declared_proof_axes)) {
        declared[axis][status] = (declared[axis][status] ?? 0) + 1;
      }
    }
    return {
      product: PRODUCT_NAME,
      version: PRODUCT_VERSION,
      project_id: this.project.config.project_id,
      bundle_count: bundles.length,
      suites: [...new Set(bundles.map((bundle) => bundle.suite_id))].sort(),
      declared_proof_axis_counts: declared,
      safety: {
        mode: "read_only_evidence_analysis",
        launches_engine: false,
        launches_gpu_workload: false,
        accepts_arbitrary_mcp_paths: false,
        accepts_arbitrary_mcp_commands: false,
      },
    };
  }

  getDebugCatalog() {
    return {
      buffers: BUFFER_CATALOG,
      custom_semantics: "custom.<name> with an explicit kind",
      workflows: WORKFLOWS,
      proof_axes: PROOF_AXES,
    };
  }

  listBundles(filters) {
    return listBundles(this.project, filters);
  }

  async getBundle(bundleId) {
    const bundle = await loadBundle(this.project, bundleId);
    return {
      manifest: bundle.manifest,
      integrity: "not_rehashed_by_this_call",
      next_step: `Call validate_bundle for ${bundleId} to re-hash every artifact and verify the manifest seal.`,
    };
  }

  validateBundle(bundleId) {
    return validateBundle(this.project, bundleId);
  }

  async listBuffers(bundleId) {
    const bundle = await loadBundle(this.project, bundleId);
    return bundle.manifest.buffers.map((entry) => ({
      semantic: entry.semantic,
      kind: entry.kind ?? BUFFER_CATALOG.find((known) => known.semantic === entry.semantic)?.kind,
      path: entry.path,
      sha256: entry.sha256,
      color_space: entry.color_space ?? null,
    }));
  }

  async inspectBuffer(bundleId, semantic, { includePreview = false } = {}) {
    const bundle = await loadBundle(this.project, bundleId);
    const tensor = await loadBufferTensor(
      bundle.bundleRoot,
      findBuffer(bundle.manifest, semantic),
      bundle.project.limits,
      bundle.manifest.identity,
    );
    const analysis = analyzeTensor(tensor, { limits: bundle.project.limits });
    if (includePreview) {
      const preview = tensorPreviewPng(tensor);
      if (preview.length > bundle.project.limits.maxPreviewBytes) {
        fail("preview_too_large", "Generated preview exceeds the configured preview limit", {
          bytes: preview.length,
          maxBytes: bundle.project.limits.maxPreviewBytes,
        });
      }
      analysis._media = [{ mimeType: "image/png", data: preview }];
    }
    return analysis;
  }

  compareBuffers(args) {
    return compareBundleBuffers(
      this.project,
      args.baseline_bundle_id,
      args.candidate_bundle_id,
      args.semantic,
      {
        threshold: args.threshold,
        maskSemantic: args.mask_semantic,
        selectedIds: args.selected_ids,
        includeHeatmap: args.include_heatmap,
      },
    );
  }

  diagnoseVisual(args) {
    return diagnoseVisual(this.project, {
      baselineBundleId: args.baseline_bundle_id,
      candidateBundleId: args.candidate_bundle_id,
      symptom: args.symptom,
      threshold: args.threshold,
    });
  }

  triageSuite(args) {
    return triageSuite(this.project, {
      suiteId: args.suite_id,
      baselineSet: args.baseline_set,
      candidateSet: args.candidate_set,
      symptom: args.symptom,
      threshold: args.threshold,
    });
  }

  async analyzeTrace(bundleId) {
    const bundle = await loadBundle(this.project, bundleId);
    const loaded = await readTrace(bundle);
    return {
      ...analyzeTrace(loaded.trace, { frameBudgetMs: this.project.config.frame_budget_ms }),
      bundle_identity_join: loaded.identityJoin,
    };
  }

  async compareTraces(baselineBundleId, candidateBundleId) {
    const [baseline, candidate] = await Promise.all([
      loadBundle(this.project, baselineBundleId),
      loadBundle(this.project, candidateBundleId),
    ]);
    const [baselineTrace, candidateTrace] = await Promise.all([readTrace(baseline), readTrace(candidate)]);
    return {
      ...compareTraces(baselineTrace.trace, candidateTrace.trace, {
        frameBudgetMs: this.project.config.frame_budget_ms,
      }),
      bundle_identity_joins: {
        baseline: baselineTrace.identityJoin,
        candidate: candidateTrace.identityJoin,
      },
    };
  }

  planCapture(symptom) {
    return planCapture(symptom);
  }
}
