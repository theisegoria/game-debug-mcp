import { StringDecoder } from "node:string_decoder";

import { PRODUCT_NAME, PRODUCT_VERSION, SUPPORTED_MCP_PROTOCOLS } from "./constants.mjs";
import { TOOLS, validateToolInput } from "./contract.mjs";
import { asPublicError } from "./errors.mjs";
import { GameDebugService } from "./service.mjs";

function jsonSafe(value) {
  if (Buffer.isBuffer(value)) return undefined;
  if (Array.isArray(value)) return value.map(jsonSafe).filter((entry) => entry !== undefined);
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value)
        .map(([key, entry]) => [key, jsonSafe(entry)])
        .filter(([, entry]) => entry !== undefined),
    );
  }
  if (typeof value === "number" && !Number.isFinite(value)) return String(value).toLowerCase();
  return value;
}

function extractMedia(result) {
  const media = [];
  if (result?._media) {
    media.push(...result._media);
    delete result._media;
  }
  if (result?.comparison?.heatmap_png) {
    media.push({ mimeType: "image/png", data: result.comparison.heatmap_png });
    delete result.comparison.heatmap_png;
  }
  return media;
}

async function dispatch(service, name, args) {
  if (name === "get_project_status") return service.getProjectStatus();
  if (name === "get_debug_catalog") return service.getDebugCatalog();
  if (name === "list_bundles") return service.listBundles(args);
  if (name === "get_bundle") return service.getBundle(args.bundle_id);
  if (name === "validate_bundle") return service.validateBundle(args.bundle_id);
  if (name === "list_buffers") return service.listBuffers(args.bundle_id);
  if (name === "inspect_buffer") return service.inspectBuffer(args.bundle_id, args.semantic, { includePreview: args.include_preview });
  if (name === "compare_buffers") return service.compareBuffers(args);
  if (name === "diagnose_visual") return service.diagnoseVisual(args);
  if (name === "triage_suite") return service.triageSuite(args);
  if (name === "analyze_trace") return service.analyzeTrace(args.bundle_id);
  if (name === "compare_traces") return service.compareTraces(args.baseline_bundle_id, args.candidate_bundle_id);
  if (name === "plan_capture") return service.planCapture(args.symptom);
  throw new TypeError(`Unknown tool: ${name}`);
}

function writeMessage(output, message) {
  output.write(`${JSON.stringify(message)}\n`);
}

function rpcError(id, code, message, data = undefined) {
  return { jsonrpc: "2.0", id, error: { code, message, ...(data === undefined ? {} : { data }) } };
}

async function* readBoundedLines(input, maxBytes = 4 * 1024 * 1024) {
  const decoder = new StringDecoder("utf8");
  let current = "";
  let currentBytes = 0;
  let discarding = false;
  for await (const chunk of input) {
    let text = typeof chunk === "string" ? chunk : decoder.write(chunk);
    while (text.length) {
      const newline = text.indexOf("\n");
      const piece = newline === -1 ? text : text.slice(0, newline);
      if (!discarding) {
        currentBytes += Buffer.byteLength(piece);
        if (currentBytes > maxBytes) {
          current = "";
          discarding = true;
        } else {
          current += piece;
        }
      }
      if (newline === -1) break;
      yield discarding
        ? { oversized: true, line: "" }
        : { oversized: false, line: current.endsWith("\r") ? current.slice(0, -1) : current };
      current = "";
      currentBytes = 0;
      discarding = false;
      text = text.slice(newline + 1);
    }
  }
  const tail = decoder.end();
  if (tail && !discarding) {
    currentBytes += Buffer.byteLength(tail);
    if (currentBytes > maxBytes) discarding = true;
    else current += tail;
  }
  if (discarding) yield { oversized: true, line: "" };
  else if (current.length) yield { oversized: false, line: current };
}

export async function runMcpServer({ projectRoot, input = process.stdin, output = process.stdout } = {}) {
  const service = await GameDebugService.open(projectRoot ?? process.cwd());
  let initialized = false;
  let initializeResponded = false;
  for await (const { line, oversized } of readBoundedLines(input)) {
    if (oversized) {
      writeMessage(output, rpcError(null, -32600, "Message exceeds 4 MiB limit"));
      continue;
    }
    if (!line.trim()) continue;
    let request;
    try {
      request = JSON.parse(line);
    } catch (error) {
      writeMessage(output, rpcError(null, -32700, "Parse error", { message: error.message }));
      continue;
    }
    if (!request || typeof request !== "object" || Array.isArray(request)) {
      writeMessage(output, rpcError(null, -32600, "Invalid Request"));
      continue;
    }
    if (request.jsonrpc !== "2.0" || typeof request.method !== "string") {
      if ("id" in request) writeMessage(output, rpcError(request.id ?? null, -32600, "Invalid Request"));
      continue;
    }
    const id = request.id;
    const isNotification = id === undefined;
    if (request.method === "notifications/initialized") {
      if (initializeResponded) initialized = true;
      continue;
    }
    if (request.method === "notifications/cancelled") continue;
    if (request.method === "initialize") {
      if (isNotification) continue;
      if (initializeResponded) {
        writeMessage(output, rpcError(id, -32600, "Server is already initialized"));
        continue;
      }
      const requested = request.params?.protocolVersion;
      const protocolVersion = SUPPORTED_MCP_PROTOCOLS.includes(requested) ? requested : SUPPORTED_MCP_PROTOCOLS[0];
      writeMessage(output, {
        jsonrpc: "2.0",
        id,
        result: {
          protocolVersion,
          capabilities: { tools: { listChanged: false } },
          serverInfo: { name: "game-debug-mcp", title: PRODUCT_NAME, version: PRODUCT_VERSION },
          instructions:
            "Analyze sealed frame bundles. Begin with get_project_status, preserve proof boundaries, and use plan_capture when evidence is missing.",
        },
      });
      initializeResponded = true;
      continue;
    }
    if (request.method === "ping") {
      if (!isNotification) writeMessage(output, { jsonrpc: "2.0", id, result: {} });
      continue;
    }
    if (!initialized) {
      if (!isNotification) writeMessage(output, rpcError(id, -32002, "Server not initialized"));
      continue;
    }
    if (request.method === "tools/list") {
      if (!isNotification) writeMessage(output, { jsonrpc: "2.0", id, result: { tools: TOOLS } });
      continue;
    }
    if (request.method === "tools/call") {
      if (isNotification) continue;
      const tool = TOOLS.find((entry) => entry.name === request.params?.name);
      if (!tool) {
        writeMessage(output, rpcError(id, -32602, "Unknown tool", { name: request.params?.name }));
        continue;
      }
      try {
        const args = validateToolInput(tool.inputSchema, request.params?.arguments ?? {});
        const raw = await dispatch(service, tool.name, args);
        const media = extractMedia(raw);
        const structured = jsonSafe(raw);
        writeMessage(output, {
          jsonrpc: "2.0",
          id,
          result: {
            content: [
              { type: "text", text: JSON.stringify(structured, null, 2) },
              ...media.map((item) => ({ type: "image", mimeType: item.mimeType, data: item.data.toString("base64") })),
            ],
            structuredContent: structured,
          },
        });
      } catch (error) {
        const structured = asPublicError(error);
        writeMessage(output, {
          jsonrpc: "2.0",
          id,
          result: {
            isError: true,
            content: [{ type: "text", text: JSON.stringify(structured, null, 2) }],
            structuredContent: structured,
          },
        });
      }
      continue;
    }
    if (!isNotification) writeMessage(output, rpcError(id, -32601, "Method not found", { method: request.method }));
  }
}
