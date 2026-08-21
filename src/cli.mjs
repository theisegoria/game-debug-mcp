import path from "node:path";

import { createDemoProject } from "./demo.mjs";
import { asPublicError } from "./errors.mjs";
import { ingestBundle } from "./evidence.mjs";
import { runMcpServer } from "./mcp-server.mjs";
import { initProject } from "./project.mjs";
import { generateReport } from "./report.mjs";
import { GameDebugService } from "./service.mjs";

const HELP = `Game Debug MCP — evidence-backed game rendering diagnosis

Usage:
  game-debug init <project-root> [--project-id <id>] [--force]
  game-debug demo <project-root> [--force]
  game-debug ingest <manifest.json> [--project <root>]
  game-debug status [--project <root>]
  game-debug catalog [--project <root>]
  game-debug list [--suite <id>] [--set <id>] [--case <id>] [--project <root>]
  game-debug get <bundle-id> [--project <root>]
  game-debug validate <bundle-id> [--project <root>]
  game-debug inspect <bundle-id> <semantic> [--project <root>]
  game-debug compare <baseline> <candidate> <semantic> [--threshold <n>] [--mask <semantic>] [--ids <1,2>] [--project <root>]
  game-debug diagnose <baseline> <candidate> <symptom> [--threshold <n>] [--project <root>]
  game-debug triage <suite-id> <symptom> [--baseline-set baseline] [--candidate-set candidate] [--project <root>]
  game-debug analyze-trace <bundle-id> [--project <root>]
  game-debug compare-traces <baseline> <candidate> [--project <root>]
  game-debug plan-capture <symptom> [--project <root>]
  game-debug report <baseline> <candidate> <symptom> --out <report.html> [--project <root>]
  game-debug mcp [--project <root>]

JSON-producing commands accept --compact. Options and positional counts are strict.
MCP tools are read-only and never accept paths or commands.`;

const COMMANDS = Object.freeze({
  init: { arity: 1, options: ["project_id", "force", "compact"] },
  demo: { arity: 1, options: ["force", "compact"] },
  ingest: { arity: 1, options: ["project", "compact"] },
  status: { arity: 0, options: ["project", "compact"] },
  catalog: { arity: 0, options: ["project", "compact"] },
  list: { arity: 0, options: ["suite", "set", "case", "project", "compact"] },
  get: { arity: 1, options: ["project", "compact"] },
  validate: { arity: 1, options: ["project", "compact"] },
  inspect: { arity: 2, options: ["project", "compact"] },
  compare: { arity: 3, options: ["threshold", "mask", "ids", "project", "compact"] },
  diagnose: { arity: 3, options: ["threshold", "project", "compact"] },
  triage: {
    arity: 2,
    options: ["baseline_set", "candidate_set", "threshold", "project", "compact"],
  },
  "analyze-trace": { arity: 1, options: ["project", "compact"] },
  "compare-traces": { arity: 2, options: ["project", "compact"] },
  "plan-capture": { arity: 1, options: ["project", "compact"] },
  report: { arity: 3, options: ["out", "threshold", "project", "compact"] },
  mcp: { arity: 0, options: ["project"] },
});

function parseArguments(argv) {
  const positionals = [];
  const options = {};
  const booleanOptions = new Set(["compact", "force"]);
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (!token.startsWith("--")) {
      positionals.push(token);
      continue;
    }
    const equal = token.indexOf("=");
    const key = token.slice(2, equal === -1 ? undefined : equal).replaceAll("-", "_");
    if (!key) throw new TypeError("Option name cannot be empty");
    if (Object.hasOwn(options, key)) throw new TypeError(`Duplicate option: --${key.replaceAll("_", "-")}`);
    if (equal !== -1) {
      const value = token.slice(equal + 1);
      if (booleanOptions.has(key)) {
        if (!["true", "false"].includes(value)) throw new TypeError(`--${key.replaceAll("_", "-")} expects true or false`);
        options[key] = value === "true";
      } else {
        if (!value) throw new TypeError(`--${key.replaceAll("_", "-")} requires a value`);
        options[key] = value;
      }
    } else if (booleanOptions.has(key)) {
      options[key] = true;
    } else if (argv[index + 1] !== undefined && !argv[index + 1].startsWith("--")) {
      options[key] = argv[index + 1];
      index += 1;
    } else {
      throw new TypeError(`--${key.replaceAll("_", "-")} requires a value`);
    }
  }
  return { positionals, options };
}

function required(positionals, index, label) {
  if (!positionals[index]) throw new TypeError(`Missing ${label}`);
  return positionals[index];
}

function validateCommandArguments(command, positionals, options) {
  const contract = COMMANDS[command];
  if (!contract) throw new TypeError(`Unknown command: ${command}`);
  if (positionals.length !== contract.arity) {
    throw new TypeError(
      `${command} expects ${contract.arity} positional argument${contract.arity === 1 ? "" : "s"}; received ${positionals.length}`,
    );
  }
  for (const option of Object.keys(options)) {
    if (!contract.options.includes(option)) {
      throw new TypeError(`Unknown option for ${command}: --${option.replaceAll("_", "-")}`);
    }
  }
}

function numberOption(value, label) {
  if (value === undefined) return undefined;
  if (!["string", "number"].includes(typeof value)) throw new TypeError(`${label} must be a finite number`);
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) throw new TypeError(`${label} must be a finite number`);
  return parsed;
}

function idListOption(value) {
  if (value === undefined) return undefined;
  const parsed = String(value)
    .split(",")
    .filter(Boolean)
    .map((entry) => numberOption(entry, "ids"));
  if (!parsed.length || parsed.some((entry) => !Number.isSafeInteger(entry))) {
    throw new TypeError("ids must be a comma-separated list of safe integers");
  }
  return parsed;
}

function cleanForJson(value) {
  if (Buffer.isBuffer(value)) return { bytes: value.length, omitted: "binary_media" };
  if (Array.isArray(value)) return value.map(cleanForJson);
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, cleanForJson(item)]));
  if (typeof value === "number" && !Number.isFinite(value)) return String(value).toLowerCase();
  return value;
}

export async function runCli(argv = process.argv.slice(2), { stdout = process.stdout, stderr = process.stderr } = {}) {
  const [command, ...rest] = argv;
  if (!command || ["help", "--help", "-h"].includes(command)) {
    stdout.write(`${HELP}\n`);
    return 0;
  }
  try {
    const { positionals, options } = parseArguments(rest);
    validateCommandArguments(command, positionals, options);
    const projectRoot = path.resolve(options.project === undefined ? process.cwd() : options.project);
    let result;
    if (command === "init") {
      result = await initProject(path.resolve(required(positionals, 0, "project root")), {
        projectId: options.project_id,
        force: Boolean(options.force),
      });
    } else if (command === "demo") {
      result = await createDemoProject(path.resolve(required(positionals, 0, "demo project root")), {
        force: Boolean(options.force),
      });
    } else if (command === "ingest") {
      result = await ingestBundle(projectRoot, required(positionals, 0, "source manifest"));
    } else if (command === "mcp") {
      await runMcpServer({ projectRoot });
      return 0;
    } else {
      const service = await GameDebugService.open(projectRoot);
      if (command === "status") result = await service.getProjectStatus();
      else if (command === "catalog") result = service.getDebugCatalog();
      else if (command === "list") {
        result = await service.listBundles({ suite_id: options.suite, set_id: options.set, case_id: options.case });
      } else if (command === "get") result = await service.getBundle(required(positionals, 0, "bundle id"));
      else if (command === "validate") result = await service.validateBundle(required(positionals, 0, "bundle id"));
      else if (command === "inspect") {
        result = await service.inspectBuffer(required(positionals, 0, "bundle id"), required(positionals, 1, "semantic"));
      } else if (command === "compare") {
        result = await service.compareBuffers({
          baseline_bundle_id: required(positionals, 0, "baseline bundle id"),
          candidate_bundle_id: required(positionals, 1, "candidate bundle id"),
          semantic: required(positionals, 2, "semantic"),
          threshold: numberOption(options.threshold, "threshold"),
          mask_semantic: options.mask,
          selected_ids: idListOption(options.ids),
        });
      } else if (command === "diagnose") {
        result = await service.diagnoseVisual({
          baseline_bundle_id: required(positionals, 0, "baseline bundle id"),
          candidate_bundle_id: required(positionals, 1, "candidate bundle id"),
          symptom: required(positionals, 2, "symptom"),
          threshold: numberOption(options.threshold, "threshold"),
        });
      } else if (command === "triage") {
        result = await service.triageSuite({
          suite_id: required(positionals, 0, "suite id"),
          symptom: required(positionals, 1, "symptom"),
          baseline_set: options.baseline_set ?? "baseline",
          candidate_set: options.candidate_set ?? "candidate",
          threshold: numberOption(options.threshold, "threshold"),
        });
      } else if (command === "analyze-trace") {
        result = await service.analyzeTrace(required(positionals, 0, "bundle id"));
      } else if (command === "compare-traces") {
        result = await service.compareTraces(
          required(positionals, 0, "baseline bundle id"),
          required(positionals, 1, "candidate bundle id"),
        );
      } else if (command === "plan-capture") {
        result = service.planCapture(required(positionals, 0, "symptom"));
      } else if (command === "report") {
        if (!options.out || options.out === true) throw new TypeError("report requires --out <report.html>");
        result = await generateReport(service, {
          baselineBundleId: required(positionals, 0, "baseline bundle id"),
          candidateBundleId: required(positionals, 1, "candidate bundle id"),
          symptom: required(positionals, 2, "symptom"),
          outputPath: path.resolve(options.out),
          threshold: numberOption(options.threshold, "threshold"),
        });
      } else {
        throw new TypeError(`Unknown command: ${command}`);
      }
    }
    stdout.write(`${JSON.stringify(cleanForJson(result), null, options.compact ? 0 : 2)}\n`);
    return 0;
  } catch (error) {
    stderr.write(`${JSON.stringify(asPublicError(error), null, 2)}\n`);
    return 1;
  }
}
