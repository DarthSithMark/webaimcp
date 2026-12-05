import { describe, expect, it } from "vitest";
import { ActionParseError, buildActionSchema, parseAction } from "../src/agent/action";

const tools = ["board_add_card", "board_get"];

describe("agent action parsing", () => {
  it("builds a schema that constrains tool names", () => {
    const schema = buildActionSchema(tools);
    const properties = schema.schema.properties as {
      tool?: { enum?: string[] };
      type?: { enum?: string[] };
    };

    expect(properties.tool?.enum).toEqual(tools);
    expect(properties.type?.enum).toEqual(["tool", "final"]);
  });

  it("parses JSON wrapped in a markdown fence", () => {
    const raw = '```json\n{"thought":"leg los","type":"tool","tool":"board_add_card","args":{"title":"X"}}\n```';
    const action = parseAction(raw, tools);

    expect(action.type).toBe("tool");
    if (action.type === "tool") {
      expect(action.tool).toBe("board_add_card");
      expect(action.args.title).toBe("X");
    }
  });

  it("parses a final answer", () => {
    const action = parseAction('{"thought":"fertig","type":"final","answer":"Erledigt."}', tools);
    expect(action).toEqual({ type: "final", thought: "fertig", answer: "Erledigt." });
  });

  it("rejects unknown tools", () => {
    expect(() =>
      parseAction('{"thought":"x","type":"tool","tool":"drop_database","args":{}}', tools),
    ).toThrow(ActionParseError);
  });

  it("rejects a final action without an answer", () => {
    expect(() => parseAction('{"thought":"x","type":"final"}', tools)).toThrow(ActionParseError);
  });

  it("rejects text without a JSON object", () => {
    expect(() => parseAction("Ich würde gerne helfen.", tools)).toThrow(ActionParseError);
  });
});
