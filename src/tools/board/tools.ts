import { z } from "zod";
import { defineTool, type AnyTool } from "../../core/tool";
import { COLUMNS, type Board, type BoardStore, type Column } from "./store";

const WIP_LIMIT = 3;

const columnSchema = z.enum(COLUMNS).describe('Spalte: "backlog", "doing" oder "done".');
const cardIdSchema = z
  .string()
  .regex(/^CARD-\d+$/i, 'Karten-ID im Format "CARD-1".')
  .transform((value) => value.toUpperCase());

function count(board: Board, column: Column): number {
  return board.cards.filter((card) => card.column === column).length;
}

function nextId(board: Board): string {
  const highest = board.cards.reduce((max, card) => {
    const value = Number(card.id.replace(/\D/g, ""));
    return Number.isFinite(value) ? Math.max(max, value) : max;
  }, 0);
  return `CARD-${highest + 1}`;
}

function snapshot(board: Board) {
  return {
    version: board.version,
    counts: {
      backlog: count(board, "backlog"),
      doing: count(board, "doing"),
      done: count(board, "done"),
    },
    cards: board.cards,
  };
}

function findCard(board: Board, id: string) {
  const card = board.cards.find((candidate) => candidate.id === id);
  if (!card) throw new Error(`Karte ${id} existiert nicht.`);
  return card;
}

/**
 * Board logic lives here, not in the UI and not in the model.
 * Both the human buttons and the agent go through these tools.
 */
export function createBoardTools(store: BoardStore): AnyTool[] {
  let queue: Promise<unknown> = Promise.resolve();

  const locked = <T>(task: () => Promise<T>): Promise<T> => {
    const run = queue.then(task, task);
    queue = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  };

  const mutate = (change: (board: Board) => string) =>
    locked(async () => {
      const board = await store.load();
      const message = change(board);
      board.version += 1;
      await store.save(board);
      return { message, ...snapshot(board) };
    });

  return [
    defineTool({
      name: "board_get",
      title: "Board lesen",
      description:
        "Gibt den kompletten aktuellen Board-Zustand mit Karten-IDs, Titeln, Notizen und Spalten zurück. Vor jeder Änderung aufrufen.",
      inputSchema: z.object({}),
      annotations: { readOnlyHint: true, idempotentHint: true },
      run: async () => {
        const board = await store.load();
        return snapshot(board);
      },
    }),

    defineTool({
      name: "board_add_card",
      title: "Karte anlegen",
      description:
        "Legt eine neue Karte an. Maximal 3 Karten dürfen gleichzeitig in 'doing' liegen. Titel kurz halten, Details in note.",
      inputSchema: z.object({
        title: z.string().trim().min(1).max(80).describe("Kurzer Kartentitel."),
        note: z.string().max(1000).default("").describe("Optionaler Inhalt, z. B. URL oder Zusammenfassung."),
        column: columnSchema.default("backlog"),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
      run: async ({ title, note, column }) =>
        mutate((board) => {
          if (column === "doing" && count(board, "doing") >= WIP_LIMIT) {
            throw new Error(`WIP-Limit erreicht: höchstens ${WIP_LIMIT} Karten in "doing".`);
          }
          const now = new Date().toISOString();
          const card = {
            id: nextId(board),
            title,
            note,
            column,
            createdAt: now,
            updatedAt: now,
          };
          board.cards.push(card);
          return `Karte ${card.id} "${title}" in "${column}" angelegt.`;
        }),
    }),

    defineTool({
      name: "board_move_card",
      title: "Karte verschieben",
      description:
        'Verschiebt eine Karte in eine andere Spalte. Regel: "backlog" → "done" ist nicht erlaubt, der Weg geht über "doing". In "doing" maximal 3 Karten.',
      inputSchema: z.object({
        id: cardIdSchema,
        column: columnSchema,
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
      run: async ({ id, column }) =>
        mutate((board) => {
          const card = findCard(board, id);
          if (card.column === column) {
            return `Karte ${id} ist bereits in "${column}".`;
          }
          if (card.column === "backlog" && column === "done") {
            throw new Error(`Regelverstoß: ${id} darf nicht direkt von "backlog" nach "done". Erst nach "doing" verschieben.`);
          }
          if (column === "doing" && count(board, "doing") >= WIP_LIMIT) {
            throw new Error(`WIP-Limit erreicht: höchstens ${WIP_LIMIT} Karten in "doing".`);
          }
          card.column = column;
          card.updatedAt = new Date().toISOString();
          return `Karte ${id} nach "${column}" verschoben.`;
        }),
    }),

    defineTool({
      name: "board_update_card",
      title: "Karte bearbeiten",
      description: "Ändert Titel oder Notiz einer bestehenden Karte.",
      inputSchema: z.object({
        id: cardIdSchema,
        title: z.string().trim().min(1).max(80).optional(),
        note: z.string().max(1000).optional(),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
      run: async ({ id, title, note }) =>
        mutate((board) => {
          const card = findCard(board, id);
          if (title === undefined && note === undefined) {
            return `Keine Änderung an ${id}.`;
          }
          if (title !== undefined) card.title = title;
          if (note !== undefined) card.note = note;
          card.updatedAt = new Date().toISOString();
          return `Karte ${id} aktualisiert.`;
        }),
    }),

    defineTool({
      name: "board_delete_card",
      title: "Karte löschen",
      description: "Löscht eine Karte endgültig. Erfordert eine Nutzerbestätigung.",
      inputSchema: z.object({ id: cardIdSchema }),
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true },
      run: async ({ id }) =>
        mutate((board) => {
          findCard(board, id);
          board.cards = board.cards.filter((card) => card.id !== id);
          return `Karte ${id} gelöscht.`;
        }),
    }),

    defineTool({
      name: "board_clear",
      title: "Board leeren",
      description: "Löscht alle Karten. Erfordert eine Nutzerbestätigung.",
      inputSchema: z.object({}),
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true },
      run: async () =>
        mutate((board) => {
          const removed = board.cards.length;
          board.cards = [];
          return `${removed} Karten gelöscht.`;
        }),
    }),
  ];
}
