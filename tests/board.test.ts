import { describe, expect, it } from "vitest";
import { ToolRegistry } from "../src/core/tool";
import { createBoardTools } from "../src/tools/board/tools";
import { MemoryBoardStore } from "../src/tools/board/store";

function setup() {
  const registry = new ToolRegistry(createBoardTools(new MemoryBoardStore()));
  return registry;
}

interface Snapshot {
  version: number;
  counts: { backlog: number; doing: number; done: number };
  cards: Array<{ id: string; title: string; column: string; note: string }>;
  message?: string;
}

describe("board tools", () => {
  it("publishes JSON schemas with required fields", () => {
    const registry = setup();
    const tools = registry.list();
    const add = tools.find((tool) => tool.name === "board_add_card");

    expect(tools.map((tool) => tool.name)).toContain("board_get");
    expect(add?.inputSchema.type).toBe("object");
    expect((add?.inputSchema as { required?: string[] }).required).toContain("title");
    expect(add?.annotations?.destructiveHint).toBe(false);
  });

  it("adds a card and returns the new board state", async () => {
    const registry = setup();
    const added = await registry.call("board_add_card", { title: "WebMCP testen" });
    const snapshot = added.structuredContent as Snapshot;

    expect(added.isError).toBe(false);
    expect(snapshot.cards).toHaveLength(1);
    expect(snapshot.cards[0]).toMatchObject({ id: "CARD-1", title: "WebMCP testen", column: "backlog" });
  });

  it("rejects a direct backlog -> done move", async () => {
    const registry = setup();
    await registry.call("board_add_card", { title: "Regel prüfen" });
    const moved = await registry.call("board_move_card", { id: "CARD-1", column: "done" });

    expect(moved.isError).toBe(true);
    expect(moved.content[0]?.text).toContain("Regelverstoß");
  });

  it("enforces the WIP limit of three cards in doing", async () => {
    const registry = setup();
    for (let index = 1; index <= 3; index += 1) {
      const result = await registry.call("board_add_card", {
        title: `Karte ${index}`,
        column: "doing",
      });
      expect(result.isError).toBe(false);
    }

    const fourth = await registry.call("board_add_card", { title: "Karte 4", column: "doing" });
    expect(fourth.isError).toBe(true);
    expect(fourth.content[0]?.text).toContain("WIP-Limit");
  });

  it("moves through doing to done", async () => {
    const registry = setup();
    await registry.call("board_add_card", { title: "Durchlauf" });
    await registry.call("board_move_card", { id: "CARD-1", column: "doing" });
    const moved = await registry.call("board_move_card", { id: "CARD-1", column: "done" });
    const snapshot = moved.structuredContent as Snapshot;

    expect(moved.isError).toBe(false);
    expect(snapshot.cards[0]?.column).toBe("done");
    expect(snapshot.counts.done).toBe(1);
  });

  it("deletes a card", async () => {
    const registry = setup();
    await registry.call("board_add_card", { title: "Weg damit" });
    await registry.call("board_delete_card", { id: "CARD-1" });
    const after = await registry.call("board_get", {});
    const snapshot = after.structuredContent as Snapshot;

    expect(snapshot.cards).toHaveLength(0);
  });

  it("validates arguments before running", async () => {
    const registry = setup();
    const result = await registry.call("board_move_card", { id: "nope", column: "done" });

    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain("Invalid arguments");
  });
});
