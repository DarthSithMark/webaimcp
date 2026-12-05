import type { ToolDescriptor } from "../core/tool";
import { McpClient, type TrafficLogger } from "./client";
import { StreamableHttpTransport } from "./http-transport";
import { PortTransport } from "./port-transport";

export interface LocalConnection {
  client: McpClient;
  worker: Worker;
  tools: ToolDescriptor[];
}

export async function connectLocalMcp(log?: TrafficLogger): Promise<LocalConnection> {
  const worker = new Worker(new URL("./server.worker.ts", import.meta.url), {
    type: "module",
    name: "webaimcp-mcp",
  });

  const channel = new MessageChannel();
  worker.postMessage({ type: "connect" }, [channel.port2]);

  const client = new McpClient(new PortTransport(channel.port1), "local", log);
  await client.connect();
  const tools = await client.listTools();
  return { client, worker, tools };
}

export interface RemoteConnection {
  client: McpClient;
  tools: ToolDescriptor[];
}

/**
 * Public Microsoft Learn MCP server. Streamable HTTP + SSE, CORS `*`, no auth.
 * It is a real remote MCP server and works directly from the browser.
 */
export async function connectMicrosoftLearn(log?: TrafficLogger): Promise<RemoteConnection> {
  const transport = new StreamableHttpTransport({
    url: "https://learn.microsoft.com/api/mcp",
    protocolVersion: "2025-06-18",
  });
  const client = new McpClient(transport, "learn", log);
  await client.connect(30_000);
  const tools = await client.listTools(30_000);
  return { client, tools };
}
