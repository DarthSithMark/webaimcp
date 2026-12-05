import type { JsonSchema } from "../core/tool";

export interface ToolAction {
  type: "tool";
  thought: string;
  tool: string;
  args: Record<string, unknown>;
}

export interface FinalAction {
  type: "final";
  thought: string;
  answer: string;
}

export type Action = ToolAction | FinalAction;

export class ActionParseError extends Error {}

export function buildActionSchema(toolNames: string[]): { name: string; schema: JsonSchema } {
  return {
    name: "agent_action",
    schema: {
      type: "object",
      additionalProperties: false,
      required: ["thought", "type"],
      properties: {
        thought: { type: "string", maxLength: 400 },
        type: { type: "string", enum: ["tool", "final"] },
        tool: { type: "string", enum: toolNames },
        args: { type: "object", properties: {}, additionalProperties: true },
        answer: { type: "string", maxLength: 4000 },
      },
    },
  };
}

export function parseAction(raw: string, toolNames: string[]): Action {
  const json = extractJsonObject(raw);

  let value: unknown;
  try {
    value = JSON.parse(json);
  } catch {
    throw new ActionParseError("Die Antwort war kein gültiges JSON.");
  }

  if (!isRecord(value)) {
    throw new ActionParseError("Die Antwort muss ein JSON-Objekt sein.");
  }

  const thought = typeof value.thought === "string" ? value.thought.slice(0, 400) : "";

  if (value.type === "final") {
    if (typeof value.answer !== "string" || !value.answer.trim()) {
      throw new ActionParseError('Bei type="final" ist ein nicht-leeres Feld "answer" nötig.');
    }
    return { type: "final", thought, answer: value.answer.trim().slice(0, 4000) };
  }

  if (value.type === "tool") {
    if (typeof value.tool !== "string" || !toolNames.includes(value.tool)) {
      throw new ActionParseError(
        `Unbekanntes Tool "${String(value.tool)}". Erlaubt: ${toolNames.join(", ")}.`,
      );
    }
    return {
      type: "tool",
      thought,
      tool: value.tool,
      args: isRecord(value.args) ? value.args : {},
    };
  }

  throw new ActionParseError('Feld "type" muss "tool" oder "final" sein.');
}

function extractJsonObject(raw: string): string {
  const start = raw.indexOf("{");
  const end = raw.lastIndexOf("}");
  if (start === -1 || end <= start) {
    throw new ActionParseError("Kein JSON-Objekt in der Antwort gefunden.");
  }
  return raw.slice(start, end + 1);
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
