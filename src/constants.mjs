export const PRODUCT_NAME = "Game Debug MCP";
export const PRODUCT_VERSION = "0.1.2";

export const PROJECT_SCHEMA = "org.gamedebug.project.v1";
export const BUNDLE_SCHEMA = "org.gamedebug.frame_bundle.v1";
export const TRACE_SCHEMA = "org.gamedebug.frame_trace.v1";

export const DEFAULT_LIMITS = Object.freeze({
  maxArtifactBytes: 64 * 1024 * 1024,
  maxElements: 64 * 1024 * 1024,
  maxDecodedBytes: 64 * 1024 * 1024,
  maxComparisonBytes: 128 * 1024 * 1024,
  maxTraceBytes: 16 * 1024 * 1024,
  maxTraceFrames: 100_000,
  maxPassesPerFrame: 4_096,
  maxTotalPasses: 1_000_000,
  maxTraceStringLength: 1_024,
  maxBundles: 10_000,
  maxUniqueIds: 100_000,
  maxPreviewBytes: 8 * 1024 * 1024,
});

export const PROOF_AXES = Object.freeze([
  "source_validation",
  "cpu_execution",
  "gpu_submission",
  "gpu_completion",
  "pixel_readback",
  "performance",
  "human_review",
]);

export const PROOF_STATES = Object.freeze([
  "unproven",
  "declared",
  "observed",
  "passed",
  "failed",
]);

export const BUFFER_CATALOG = Object.freeze([
  { semantic: "beauty", kind: "color", description: "Final or near-final scene color." },
  { semantic: "coverage", kind: "mask", description: "Geometry or shading coverage." },
  { semantic: "object_id", kind: "categorical", description: "Stable object or instance identifiers." },
  { semantic: "material_id", kind: "categorical", description: "Stable material identifiers." },
  { semantic: "albedo", kind: "color", description: "Base color before lighting." },
  { semantic: "normal", kind: "normal", description: "World-space or view-space normal vectors." },
  { semantic: "roughness", kind: "scalar", description: "Surface roughness." },
  { semantic: "metalness", kind: "scalar", description: "Surface metalness." },
  { semantic: "ao", kind: "scalar", description: "Ambient occlusion or visibility." },
  { semantic: "depth", kind: "scalar", description: "Linear or device depth." },
  { semantic: "motion", kind: "vector", description: "Screen-space motion vectors." },
  { semantic: "direct_light", kind: "color", description: "Direct-light contribution." },
  { semantic: "indirect_light", kind: "color", description: "Indirect-light contribution." },
  { semantic: "shadow_visibility", kind: "scalar", description: "Shadow visibility or attenuation." },
  { semantic: "history_validity", kind: "mask", description: "Temporal-history acceptance." },
  { semantic: "overdraw", kind: "scalar", description: "Per-pixel overdraw or invocation count." },
  { semantic: "lod", kind: "categorical", description: "Selected level-of-detail identifier." },
  { semantic: "residency", kind: "categorical", description: "Resource residency, page, or mip state." },
]);

export const WORKFLOWS = Object.freeze({
  blank: ["coverage", "object_id", "lod", "beauty"],
  missing_geometry: ["coverage", "object_id", "lod", "beauty"],
  wrong_material: ["material_id", "residency", "albedo", "normal", "roughness", "ao", "beauty"],
  flat_lighting: ["normal", "direct_light", "shadow_visibility", "indirect_light", "ao", "beauty"],
  wrong_shadow: ["depth", "normal", "shadow_visibility", "direct_light", "beauty"],
  temporal: ["motion", "depth", "history_validity", "beauty"],
  performance: ["overdraw", "lod", "residency", "beauty"],
});

export const SUPPORTED_MCP_PROTOCOLS = Object.freeze([
  "2025-11-25",
  "2025-06-18",
  "2025-03-26",
  "2024-11-05",
]);
