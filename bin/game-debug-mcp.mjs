#!/usr/bin/env node
import { runMcpServer } from "../src/mcp-server.mjs";
import { asPublicError } from "../src/errors.mjs";

try {
  const args = process.argv.slice(2);
  if (args.length && (args.length !== 2 || args[0] !== "--project" || !args[1])) {
    throw new TypeError("Usage: game-debug-mcp [--project <project-root>]");
  }
  const projectRoot = args.length ? args[1] : process.env.GAME_DEBUG_PROJECT ?? process.cwd();
  await runMcpServer({ projectRoot });
} catch (error) {
  process.stderr.write(`${JSON.stringify(asPublicError(error), null, 2)}\n`);
  process.exitCode = 1;
}
