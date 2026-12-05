import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { CallToolRequestSchema, ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import { ToolRegistry } from "../src/core/tool.js";
import { createBoardTools } from "../src/tools/board/tools.js";
import { MemoryBoardStore } from "../src/tools/board/store.js";

/**
 * Same tool registry, different host: expose the board to Node-based MCP
 * clients (Claude Desktop, MCP Inspector, …) over stdio.
 *
 * The browser template itself needs no Node server. This script is optional.
 */
const registry = new ToolRegistry(createBoardTools(new MemoryBoardStore()));

const server = new Server(
  { name: "webaimcp-board", version: "0.1.0" },
  { capabilities: { tools: {} } },
);

server.setRequestHandler(ListToolsRequestSchema, async () => ({
  tools: registry.list() as never,
}));

server.setRequestHandler(CallToolRequestSchema, async (request) => {
  return (await registry.call(request.params.name, request.params.arguments ?? {})) as never;
});

await server.connect(new StdioServerTransport());
console.error("webaimcp board MCP server running on stdio");
