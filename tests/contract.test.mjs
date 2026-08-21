import assert from "node:assert/strict";
import test from "node:test";

import { TOOLS, validateToolInput } from "../src/contract.mjs";

test("MCP catalog has 13 unique read-only, closed-schema tools", () => {
  assert.equal(TOOLS.length, 13);
  assert.equal(new Set(TOOLS.map((tool) => tool.name)).size, TOOLS.length);
  for (const tool of TOOLS) {
    assert.equal(tool.annotations.readOnlyHint, true);
    assert.equal(tool.annotations.destructiveHint, false);
    assert.equal(tool.inputSchema.additionalProperties, false);
  }
});

test("closed tool schemas reject arbitrary paths", () => {
  const status = TOOLS.find((tool) => tool.name === "get_project_status");
  assert.throws(() => validateToolInput(status.inputSchema, { path: "/tmp/private" }), /not allowed/);
});

test("symptom enum is generated from the runtime workflow catalog", () => {
  const tool = TOOLS.find((entry) => entry.name === "diagnose_visual");
  assert.ok(tool.inputSchema.properties.symptom.enum.includes("wrong_material"));
  assert.throws(
    () => validateToolInput(tool.inputSchema, {
      baseline_bundle_id: "a",
      candidate_bundle_id: "b",
      symptom: "invented",
    }),
    /must be one of/,
  );
});
