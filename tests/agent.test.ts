import { describe, expect, it } from "vitest";
import { z } from "zod";
import { AgentSession, type AgentEvent } from "../src/agent/loop";
import { defineTool, ToolRegistry } from "../src/core/tool";
import { MockProvider } from "../src/llm/mock";
import { createBoardTools } from "../src/tools/board/tools";
import { MemoryBoardStore } from "../src/tools/board/store";

const fakeDocsSearch = defineTool({
  name: "microsoft_docs_search",
  title: "Docs Search",
  description: "Fake Microsoft Learn search for tests.",
  inputSchema: z.object({ query: z.string() }),
  annotations: { readOnlyHint: true },
  run: async ({ query }) => ({
    results: [
      {
        title: `Treffer für ${query}`,
        contentUrl: "https://learn.microsoft.com/example",
        content: "Ein Auszug aus der Microsoft-Dokumentation.",
      },
    ],
  }),
});

function setup() {
  const registry = new ToolRegistry([
    ...createBoardTools(new MemoryBoardStore()),
    fakeDocsSearch,
  ]);

  const events: AgentEvent[] = [];
  const session = new AgentSession({
    provider: new MockProvider(),
    getTools: () => registry.list(),
    callTool: (name, args) => registry.call(name, args),
    getContext: async () => ({
      board: (await registry.call("board_get", {})).structuredContent,
    }),
    confirm: async () => true,
    onEvent: (event) => events.push(event),
  });

  return { registry, session, events };
}

describe("agent loop", () => {
  it("chains a docs search into a board card and a final answer", async () => {
    const { registry, session, events } = setup();

    const answer = await session.send("Suche nach WebMCP");

    expect(answer).toContain("angelegt");
    expect(events.some((event) => event.type === "tool" && event.name === "microsoft_docs_search")).toBe(true);
    expect(events.some((event) => event.type === "tool" && event.name === "board_add_card")).toBe(true);
    expect(events.some((event) => event.type === "final")).toBe(true);

    const board = (await registry.call("board_get", {})).structuredContent as {
      cards: Array<{ title: string; note: string }>;
    };
    expect(board.cards).toHaveLength(1);
    expect(board.cards[0]?.title).toContain("WebMCP");
    expect(board.cards[0]?.note).toContain("learn.microsoft.com");
  });

  it("feeds MCP rule violations back to the model", async () => {
    const { registry, session, events } = setup();
    await registry.call("board_add_card", { title: "Direkt nach done" });

    const answer = await session.send("Verschiebe CARD-1 nach done");

    expect(events.some((event) => event.type === "tool-result" && event.result.isError)).toBe(true);
    expect(answer).toContain("Regelverstoß");
  });
});
