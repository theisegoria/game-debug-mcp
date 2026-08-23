import { spawn } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import readline from "node:readline";
import { fileURLToPath } from "node:url";

import { createDemoProject } from "../src/demo.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const packageManifest = JSON.parse(await readFile(path.join(root, "package.json"), "utf8"));
let packageLock = null;
try {
  packageLock = JSON.parse(await readFile(path.join(root, "package-lock.json"), "utf8"));
} catch (error) {
  if (error?.code !== "ENOENT") throw error;
}
const temporary = await mkdtemp(path.join(os.tmpdir(), "game-debug-smoke-"));
const project = path.join(temporary, "demo");
await createDemoProject(project);
const child = spawn(process.execPath, [path.join(root, "bin", "game-debug-mcp.mjs"), "--project", project], {
  cwd: root,
  stdio: ["pipe", "pipe", "pipe"],
});
const lines = readline.createInterface({ input: child.stdout, crlfDelay: Infinity });
const pending = new Map();
let stderr = "";
child.stderr.setEncoding("utf8");
child.stderr.on("data", (chunk) => {
  stderr += chunk;
});
lines.on("line", (line) => {
  const message = JSON.parse(line);
  const waiter = pending.get(message.id);
  if (waiter) {
    pending.delete(message.id);
    waiter.resolve(message);
  }
});

let nextId = 1;
function request(method, params = undefined) {
  const id = nextId;
  nextId += 1;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      pending.delete(id);
      reject(new Error(`Timed out waiting for ${method}; stderr=${stderr}`));
    }, 5000);
    pending.set(id, {
      resolve(message) {
        clearTimeout(timer);
        resolve(message);
      },
    });
    child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, ...(params ? { params } : {}) })}\n`);
  });
}

function invalidRequest(value) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      pending.delete(null);
      reject(new Error(`Timed out waiting for invalid-request response; stderr=${stderr}`));
    }, 5000);
    pending.set(null, {
      resolve(message) {
        clearTimeout(timer);
        resolve(message);
      },
    });
    child.stdin.write(`${JSON.stringify(value)}\n`);
  });
}

try {
  const malformed = [];
  for (const value of [null, "request", 7, false, []]) malformed.push(await invalidRequest(value));
  const preInitialize = await request("tools/list");
  const initialized = await request("initialize", {
    protocolVersion: "2025-11-25",
    capabilities: {},
    clientInfo: { name: "protocol-smoke", version: "1" },
  });
  child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" })}\n`);
  const listed = await request("tools/list");
  const status = await request("tools/call", {
    name: "get_project_status",
    arguments: {},
  });
  const diagnosed = await request("tools/call", {
    name: "diagnose_visual",
    arguments: {
      baseline_bundle_id: "baseline-material-shift",
      candidate_bundle_id: "candidate-material-shift",
      symptom: "wrong_material",
    },
  });
  const refused = await request("tools/call", {
    name: "get_project_status",
    arguments: { path: "/tmp/not-allowed" },
  });
  const summary = {
    protocol: initialized.result.protocolVersion,
    malformed_requests_refused: malformed.every((message) => message.error?.code === -32600),
    pre_initialize_refused: preInitialize.error?.code === -32002,
    tools: listed.result.tools.length,
    all_read_only: listed.result.tools.every((tool) => tool.annotations?.readOnlyHint === true),
    package_version: packageManifest.version,
    lock_present: packageLock !== null,
    lock_version: packageLock?.version ?? null,
    lock_root_version: packageLock?.packages?.[""]?.version ?? null,
    mcp_version: initialized.result.serverInfo.version,
    status_version: status.result.structuredContent.version,
    first_divergence: diagnosed.result.structuredContent.first_divergence.semantic,
    arbitrary_path_refused: refused.result.isError === true,
  };
  if (
    summary.tools !== 13 ||
    !summary.malformed_requests_refused ||
    !summary.pre_initialize_refused ||
    !summary.all_read_only ||
    (summary.lock_present && summary.package_version !== summary.lock_version) ||
    (summary.lock_present && summary.package_version !== summary.lock_root_version) ||
    summary.package_version !== summary.mcp_version ||
    summary.package_version !== summary.status_version ||
    summary.first_divergence !== "albedo" ||
    !summary.arbitrary_path_refused
  ) {
    throw new Error(`Protocol assertions failed: ${JSON.stringify(summary)}`);
  }
  process.stdout.write(`${JSON.stringify(summary)}\n`);
} finally {
  child.kill("SIGTERM");
  lines.close();
  await rm(temporary, { recursive: true, force: true });
}
