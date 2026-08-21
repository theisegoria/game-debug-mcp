import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const skipped = new Set([".git", ".game-debug", "node_modules", "coverage"]);
const textExtensions = new Set([".mjs", ".js", ".json", ".md", ".yml", ".yaml", ".txt"]);
const files = [];

async function walk(directory) {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    if (skipped.has(entry.name)) continue;
    const absolute = path.join(directory, entry.name);
    if (entry.isDirectory()) await walk(absolute);
    else if (entry.isFile() && (textExtensions.has(path.extname(entry.name)) || entry.name === "LICENSE")) files.push(absolute);
  }
}

await walk(root);
const failures = [];
let jsonFiles = 0;
let modules = 0;
for (const absolute of files) {
  const relative = path.relative(root, absolute);
  const bytes = await readFile(absolute);
  const text = bytes.toString("utf8");
  if (text.includes("\r")) failures.push(`${relative}: contains CR line endings`);
  if (!text.endsWith("\n")) failures.push(`${relative}: missing final newline`);
  text.split("\n").forEach((line, index) => {
    if (/[ \t]+$/.test(line)) failures.push(`${relative}:${index + 1}: trailing whitespace`);
  });
  if (path.extname(absolute) === ".json") {
    jsonFiles += 1;
    try {
      JSON.parse(text);
    } catch (error) {
      failures.push(`${relative}: invalid JSON: ${error.message}`);
    }
  }
  if (path.extname(absolute) === ".mjs") {
    modules += 1;
    const checked = spawnSync(process.execPath, ["--check", absolute], { encoding: "utf8" });
    if (checked.status !== 0) failures.push(`${relative}: syntax check failed: ${checked.stderr.trim()}`);
  }
}

if (failures.length) {
  process.stderr.write(`${failures.join("\n")}\n`);
  process.exitCode = 1;
} else {
  process.stdout.write(`${JSON.stringify({ files: files.length, json_files: jsonFiles, modules, valid: true })}\n`);
}
