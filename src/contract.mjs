import { WORKFLOWS } from "./constants.mjs";

const id = { type: "string", pattern: "^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$" };
const symptom = { type: "string", enum: Object.keys(WORKFLOWS) };
const annotations = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
};

function tool(name, title, description, properties = {}, required = []) {
  return {
    name,
    title,
    description,
    inputSchema: { type: "object", properties, required, additionalProperties: false },
    annotations,
  };
}

export const TOOLS = Object.freeze([
  tool("get_project_status", "Get project status", "Summarize configured evidence without executing the game."),
  tool("get_debug_catalog", "Get debug catalog", "List standard buffer semantics, workflows, and proof axes."),
  tool(
    "list_bundles",
    "List frame bundles",
    "List saved evidence bundles using stable identifiers.",
    { suite_id: id, set_id: id, case_id: id },
  ),
  tool("get_bundle", "Get frame bundle", "Read one bundle manifest; this call does not re-hash artifacts.", { bundle_id: id }, ["bundle_id"]),
  tool("validate_bundle", "Validate frame bundle", "Re-hash every artifact and verify the bundle integrity seal.", { bundle_id: id }, ["bundle_id"]),
  tool("list_buffers", "List evidence buffers", "List the semantic buffers in one frame bundle.", { bundle_id: id }, ["bundle_id"]),
  tool(
    "inspect_buffer",
    "Inspect evidence buffer",
    "Measure ranges, distributions, invalid values, occupancy, IDs, normals, and blankness.",
    { bundle_id: id, semantic: { type: "string", minLength: 1, maxLength: 128 }, include_preview: { type: "boolean" } },
    ["bundle_id", "semantic"],
  ),
  tool(
    "compare_buffers",
    "Compare evidence buffers",
    "Compare the same semantic buffer across identity-compatible baseline and candidate bundles.",
    {
      baseline_bundle_id: id,
      candidate_bundle_id: id,
      semantic: { type: "string", minLength: 1, maxLength: 128 },
      threshold: { type: "number", minimum: 0 },
      mask_semantic: { type: "string", minLength: 1, maxLength: 128 },
      selected_ids: { type: "array", items: { type: "integer" }, maxItems: 1024 },
      include_heatmap: { type: "boolean" },
    },
    ["baseline_bundle_id", "candidate_bundle_id", "semantic"],
  ),
  tool(
    "diagnose_visual",
    "Diagnose a visual defect",
    "Find the earliest observed divergence along a symptom-specific causal workflow.",
    {
      baseline_bundle_id: id,
      candidate_bundle_id: id,
      symptom,
      threshold: { type: "number", minimum: 0 },
    },
    ["baseline_bundle_id", "candidate_bundle_id", "symptom"],
  ),
  tool(
    "triage_suite",
    "Triage a visual suite",
    "Pair baseline and candidate cases and summarize first divergences and missing evidence.",
    {
      suite_id: id,
      baseline_set: id,
      candidate_set: id,
      symptom,
      threshold: { type: "number", minimum: 0 },
    },
    ["suite_id", "symptom"],
  ),
  tool("analyze_trace", "Analyze performance trace", "Measure frame-time distribution, budget breaches, and top GPU passes.", { bundle_id: id }, ["bundle_id"]),
  tool(
    "compare_traces",
    "Compare performance traces",
    "Compare medians only after hardware, backend, workload, resolution, scale, and settings identities match.",
    { baseline_bundle_id: id, candidate_bundle_id: id },
    ["baseline_bundle_id", "candidate_bundle_id"],
  ),
  tool("plan_capture", "Plan the next capture", "Return the smallest ordered, engine-neutral observation plan for a visual symptom.", { symptom }, ["symptom"]),
]);

export function validateToolInput(schema, value, path = "arguments") {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new TypeError(`${path} must be an object`);
  const properties = schema.properties ?? {};
  for (const field of schema.required ?? []) {
    if (!(field in value)) throw new TypeError(`${path}.${field} is required`);
  }
  if (schema.additionalProperties === false) {
    for (const field of Object.keys(value)) {
      if (!(field in properties)) throw new TypeError(`${path}.${field} is not allowed`);
    }
  }
  for (const [field, item] of Object.entries(value)) {
    const rule = properties[field];
    if (!rule) continue;
    if (rule.type === "string") {
      if (typeof item !== "string") throw new TypeError(`${path}.${field} must be a string`);
      if (rule.minLength && item.length < rule.minLength) throw new TypeError(`${path}.${field} is too short`);
      if (rule.maxLength && item.length > rule.maxLength) throw new TypeError(`${path}.${field} is too long`);
      if (rule.pattern && !new RegExp(rule.pattern).test(item)) throw new TypeError(`${path}.${field} has an invalid format`);
      if (rule.enum && !rule.enum.includes(item)) throw new TypeError(`${path}.${field} must be one of ${rule.enum.join(", ")}`);
    } else if (rule.type === "number") {
      if (!Number.isFinite(item)) throw new TypeError(`${path}.${field} must be a finite number`);
      if (rule.minimum !== undefined && item < rule.minimum) throw new TypeError(`${path}.${field} must be >= ${rule.minimum}`);
    } else if (rule.type === "boolean" && typeof item !== "boolean") {
      throw new TypeError(`${path}.${field} must be a boolean`);
    } else if (rule.type === "array") {
      if (!Array.isArray(item)) throw new TypeError(`${path}.${field} must be an array`);
      if (rule.maxItems && item.length > rule.maxItems) throw new TypeError(`${path}.${field} has too many items`);
      if (rule.items?.type === "number" && item.some((entry) => !Number.isFinite(entry))) {
        throw new TypeError(`${path}.${field} must contain finite numbers`);
      }
      if (rule.items?.type === "integer" && item.some((entry) => !Number.isSafeInteger(entry))) {
        throw new TypeError(`${path}.${field} must contain safe integers`);
      }
    }
  }
  return value;
}
