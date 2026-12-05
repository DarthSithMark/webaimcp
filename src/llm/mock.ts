import type { Card, Column } from "../tools/board/store";
import type { GenerateRequest, LlmProvider, Progress, ProviderAvailability } from "./provider";

interface BoardContext {
  board?: {
    version?: number;
    counts?: Partial<Record<Column, number>>;
    cards?: Card[];
  };
}

interface DocsResult {
  title?: string;
  content?: string;
  contentUrl?: string;
}

const COLUMN_WORDS: Array<[RegExp, Column]> = [
  [/\bdoing\b|\bin arbeit\b|\bwip\b/i, "doing"],
  [/\bdone\b|\berledigt\b|\bfertig\b/i, "done"],
  [/\bbacklog\b|\bidee\b|\bneu\b/i, "backlog"],
];

const HINT = [
  "Ich bin der Mock-Provider – kein Modell-Download nötig. Befehle:",
  '• "Erstelle eine Karte: Doku zu WebMCP"',
  '• "Verschiebe CARD-1 nach doing"',
  '• "Lösche CARD-2"',
  '• "Suche nach MCP Streamable HTTP"',
  '• "Zeig das Board"',
].join("\n");

/**
 * Deterministic provider used for development and tests. It exercises the
 * exact same agent loop and MCP tools as a real model, so the plumbing can be
 * verified before downloading 1–2 GB of weights.
 */
export class MockProvider implements LlmProvider {
  readonly id = "mock";
  readonly label = "Mock (regelbasiert)";
  readonly requiresDownload = false;

  async availability(): Promise<ProviderAvailability> {
    return { available: true, detail: "Deterministischer Mock, kein Download" };
  }

  async load(onProgress: (progress: Progress) => void): Promise<void> {
    onProgress({ text: "Mock ist sofort bereit.", progress: 1 });
  }

  async generate(request: GenerateRequest): Promise<string> {
    const board = (request.context as BoardContext | undefined)?.board;
    const allowed = allowedTools(request);
    const last = request.messages.at(-1)?.content ?? "";

    const toolResult = last.match(/^TOOL_RESULT\s+([a-z0-9_]+):\s*([\s\S]*)$/i);
    if (toolResult) {
      return this.afterToolResult(toolResult[1], toolResult[2], allowed);
    }

    const text = last.trim();
    if (!text) return final("Wobei soll ich helfen?");

    if (/(?:hilfe|help|was kannst du|befehle)/i.test(text)) {
      return final(HINT);
    }

    if (/(?:zeig|status|übersicht|board|was ist|liste)/i.test(text) && !/(?:verschiebe|move|lösche|delete)/i.test(text)) {
      return final(describeBoard(board));
    }

    if (/(?:verschiebe|move|schiebe|shift)/i.test(text)) {
      const cardId = resolveCardId(text, board);
      const column = detectColumn(text);
      if (!cardId) return final("Welche Karte? Gib die ID an, z. B. CARD-1.");
      if (!column) return final("In welche Spalte? backlog, doing oder done?");
      return tool("board_move_card", { id: cardId, column }, `Verschiebe ${cardId} nach ${column}.`);
    }

    if (/(?:lösche|delete|entferne|remove)/i.test(text)) {
      const cardId = resolveCardId(text, board);
      if (!cardId) return final("Welche Karte soll gelöscht werden? Gib die ID an.");
      return tool("board_delete_card", { id: cardId }, `Lösche ${cardId}.`);
    }

    if (/(?:füge|erstelle|erzeuge|add|create|new card|neue karte)/i.test(text)) {
      const title = extractTitle(text);
      if (!title) return final("Wie soll die Karte heißen?");
      const column = detectColumn(text) ?? "backlog";
      return tool("board_add_card", { title, note: "", column }, `Lege "${title}" in ${column} an.`);
    }

    if (/(?:suche|search|recherchiere|finde|look up|find)/i.test(text) && allowed.includes("microsoft_docs_search")) {
      const query = extractQuery(text);
      return tool("microsoft_docs_search", { query }, `Suche Microsoft-Doku zu "${query}".`);
    }

    return final(HINT);
  }

  private afterToolResult(name: string, raw: string, allowed: string[]): string {
    const trimmed = raw.trimStart();
    if (trimmed.startsWith("ERROR:")) {
      return final(trimmed.slice(6).trim());
    }

    const parsed = parseJson(raw);

    if (name === "microsoft_docs_search") {
      const results = (parsed as { results?: DocsResult[] } | undefined)?.results ?? [];
      if (results.length === 0) {
        return final("Die Docs-Suche hat keine Treffer geliefert.");
      }
      if (!allowed.includes("board_add_card")) {
        const first = results[0];
        return final(`${first.title ?? "Treffer"}\n${first.contentUrl ?? ""}`);
      }
      const first = results[0];
      const title = (first.title ?? "Microsoft Docs Treffer").slice(0, 80);
      const note = [first.contentUrl, (first.content ?? "").slice(0, 600)].filter(Boolean).join("\n\n");
      return tool("board_add_card", { title, note, column: "backlog" }, "Lege den besten Treffer als Karte ab.");
    }

    if (name === "board_add_card" || name === "board_move_card" || name === "board_delete_card" || name === "board_update_card") {
      const message = (parsed as { message?: string } | undefined)?.message;
      return final(message ?? "Erledigt.");
    }

    if (name === "device_report") {
      return final(`Gerät: ${JSON.stringify(parsed)}`);
    }

    return final(`Tool ${name} ausgeführt.`);
  }
}

function allowedTools(request: GenerateRequest): string[] {
  const properties = (request.schema.schema as { properties?: Record<string, { enum?: string[] }> }).properties;
  return properties?.tool?.enum ?? [];
}

function parseJson(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    return undefined;
  }
}

function tool(name: string, args: Record<string, unknown>, thought: string): string {
  return JSON.stringify({ thought, type: "tool", tool: name, args });
}

function final(answer: string, thought = "Antworte dem Nutzer mit dem Ergebnis."): string {
  return JSON.stringify({ thought, type: "final", answer });
}

function detectColumn(text: string): Column | undefined {
  for (const [pattern, column] of COLUMN_WORDS) {
    if (pattern.test(text)) return column;
  }
  return undefined;
}

function resolveCardId(text: string, board: BoardContext["board"]): string | undefined {
  const direct = text.match(/\b(CARD-\d+)\b/i);
  if (direct) return direct[1].toUpperCase();

  const quoted = extractQuoted(text);
  if (quoted && board?.cards) {
    const match = board.cards.find((card) => card.title.toLowerCase().includes(quoted.toLowerCase()));
    if (match) return match.id;
  }
  return undefined;
}

function extractQuoted(text: string): string | undefined {
  const match = text.match(/"([^"]{1,120})"|„([^“”]{1,120})”|'([^']{1,120})'/);
  return (match?.[1] ?? match?.[2] ?? match?.[3])?.trim();
}

function extractTitle(text: string): string | undefined {
  const quoted = extractQuoted(text);
  if (quoted) return quoted.slice(0, 80);

  let candidate = text
    .replace(/^\s*(?:bitte\s+)?(?:füge|füge|erstelle|erzeuge|add|create|new)\s+/i, "")
    .replace(/^(?:eine?n?\s+)?(?:karte|card|aufgabe|task)\s*/i, "")
    .replace(/^(?:mit dem titel|namens|named|called)\s*/i, "")
    .replace(/^[:\-–]\s*/, "");

  candidate = candidate
    .replace(/\s+(?:in|nach|to|into)\s+(?:backlog|doing|done)\b.*$/i, "")
    .replace(/\s+(?:hinzu|hinzufügen|anlegen|erstellen|add)\b.*$/i, "")
    .replace(/[.!?]+$/, "")
    .trim();

  return candidate ? candidate.slice(0, 80) : undefined;
}

function extractQuery(text: string): string {
  const query = text
    .replace(/^.*?(?:suche|search|recherchiere|finde|look up|find)\s*/i, "")
    .replace(/^(?:nach|for|über|about)\s+/i, "")
    .replace(/\s+(?:in|bei|on)\s+(?:microsoft learn|ms learn|docs?)\b.*$/i, "")
    .trim();
  return query || text.trim();
}

function describeBoard(board: BoardContext["board"]): string {
  const cards = board?.cards ?? [];
  if (cards.length === 0) return "Das Board ist leer.";
  const counts = board?.counts ?? {};
  const header = `Board: ${cards.length} Karten (backlog ${counts.backlog ?? 0}, doing ${counts.doing ?? 0}, done ${counts.done ?? 0})`;
  const lines = cards.map((card) => `${card.id} [${card.column}] ${card.title}`);
  return [header, ...lines].join("\n");
}
