import { McpClient } from "../src/mcp/client.js";
import { StreamableHttpTransport } from "../src/mcp/http-transport.js";

/**
 * Connectivity probe for the public Microsoft Learn MCP server.
 * Run with: npm run mcp:probe
 */
const transport = new StreamableHttpTransport({
  url: "https://learn.microsoft.com/api/mcp",
  protocolVersion: "2025-06-18",
});

const client = new McpClient(transport, "learn");

await client.connect(30_000);
const tools = await client.listTools(30_000);

console.log(`Connected: ${client.serverInfo?.name ?? "unknown"} · protocol ${client.protocolVersion}`);
for (const tool of tools) {
  console.log(`- ${tool.name}: ${tool.description.slice(0, 80)}…`);
}

const result = await client.callTool("microsoft_docs_search", { query: "Model Context Protocol" }, 45_000);
const text = result.content.map((part) => part.text).join("");

console.log(result.isError ? `Call failed: ${text}` : `Call ok: ${text.length} chars returned`);
await client.close();
