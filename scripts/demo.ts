import { AgentSession } from "../src/agent/loop.js";
import { defineTool, ToolRegistry, type ToolDescriptor } from "../src/core/tool.js";
import { z } from "zod";
import { McpClient } from "../src/mcp/client.js";
import { StreamableHttpTransport } from "../src/mcp/http-transport.js";
import { MockProvider } from "../src/llm/mock.js";
import { createBoardTools } from "../src/tools/board/tools.js";
import { MemoryBoardStore } from "../src/tools/board/store.js";

/**
 * Headless demo of the whole stack: agent loop → MCP tools → board rules.
 *
 *   npm run demo        offline, deterministic mock provider
 *   npm run demo:live   same agent, but docs search hits the real
 *                       Microsoft Learn MCP server over Streamable HTTP
 *
 * The provider is swappable without touching any logic — that is the point
 * of the template.
 */
const live = process.argv.includes("--live");

const fakeDocsSearch = defineTool({
  name: "microsoft_docs_search",
  title: "Docs Search (offline demo)",
  description: "Fake Microsoft Learn search used when running without network.",
  inputSchema: z.object({ query: z.string() }),
  annotations: { readOnlyHint: true, idempotentHint: true },
  run: async ({ query }) => ({
    results: [
      {
        title: `MCP Streamable HTTP — ${query}`,
        contentUrl: "https://learn.microsoft.com/azure/ai-services/mcp-streamable-http",
        content:
          "Streamable HTTP transport for MCP: JSON-RPC 2.0 messages over HTTP, responses either application/json or text/event-stream.",
      },
    ],
  }),
});

interface BoardView {
  cards: Array<{ id: string; column: string; title: string }>;
}

async function getBoard(registry: ToolRegistry): Promise<BoardView> {
  const result = await registry.call("board_get", {});
  return (result.structuredContent ?? { cards: [] }) as BoardView;
}

function printResult(name: string, isError: boolean, text: string): void {
  const mark = isError ? "✗" : "✓";
  console.log(`  ${mark} ${name}: ${text.slice(0, 160).replace(/\n/g, " ")}`);
}

async function main(): Promise<void> {
  const store = new MemoryBoardStore();
  const boardTools = createBoardTools(store);

  let remoteTools: ToolDescriptor[] = [];
  let remoteClient: McpClient | undefined;

  if (live) {
    const transport = new StreamableHttpTransport({
      url: "https://learn.microsoft.com/api/mcp",
      protocolVersion: "2025-06-18",
    });
    remoteClient = new McpClient(transport, "learn");
    await remoteClient.connect(30_000);
    remoteTools = await remoteClient.listTools(30_000);
    console.log(`Live mode: connected to ${remoteClient.serverInfo?.name ?? "?"} · protocol ${remoteClient.protocolVersion}`);
    console.log(`Remote tools: ${remoteTools.map((tool) => tool.name).join(", ")}`);
  } else {
    console.log("Offline mode: deterministic mock provider + fake docs search.");
    console.log("Run `npm run demo:live` for the real Microsoft Learn MCP server.");
  }

  const localTools = boardTools;
  // Registry holds executable tools (local + offline fake). Remote tools are
  // already JSON-Schema descriptors and are routed through the MCP client.
  const registry = new ToolRegistry(live ? localTools : [...localTools, fakeDocsSearch]);

  const seen = new Set<string>();
  const agentTools: ToolDescriptor[] = [];
  for (const tool of [...registry.list(), ...remoteTools]) {
    if (seen.has(tool.name)) continue;
    seen.add(tool.name);
    agentTools.push(tool);
  }

  const callTool = async (name: string, args: Record<string, unknown>) => {
    if (live && remoteClient && remoteTools.some((tool) => tool.name === name)) {
      return remoteClient.callTool(name, args);
    }
    return registry.call(name, args);
  };

  const session = new AgentSession({
    provider: new MockProvider(),
    getTools: () => agentTools,
    callTool,
    getContext: () => getBoard(registry),
    confirm: async () => true,
    onEvent: (event) => {
      switch (event.type) {
        case "assistant":
          if (event.text) console.log(`  ▸ ${event.text}`);
          break;
        case "tool":
          console.log(`  → ${event.name} ${JSON.stringify(event.args).slice(0, 160)}`);
          break;
        case "tool-result":
          printResult(event.name, event.result.isError, event.result.content.map((part) => part.text).join(" "));
          break;
        case "final":
          console.log(`  ✔ final: ${event.text.slice(0, 200).replace(/\n/g, " ")}`);
          break;
        case "error":
          console.log(`  ✗ error: ${event.message}`);
          break;
        case "status":
          break;
      }
    },
  });

  const steps = [
    "Erstelle eine Karte: WebMCP Template testen",
    "Suche nach MCP Streamable HTTP",
    "Verschiebe CARD-1 nach doing",
  ];

  const board = await getBoard(registry);
  if (board.cards.length >= 2) {
    steps.push("Verschiebe CARD-2 nach done");
  }
  steps.push("Zeig das Board");

  for (const step of steps) {
    console.log(`\n── user ────────────────────────────────────────\n${step}`);
    await session.send(step);
  }

  const final = await getBoard(registry);
  console.log(`\n── board ──────────────────────────────────────────`);
  for (const card of final.cards) {
    console.log(`  ${card.id} [${card.column}] ${card.title}`);
  }
  console.log(`\nDemo complete. ${final.cards.length} cards on the board.`);

  await remoteClient?.close();
}

void main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
