# Neues Artefakt auf der WebAIMCP-Basis bauen

Die Basis ist absichtlich generisch: **Store → Tools → Renderer → Tests**. Das Research Board ist nur eine Instanz dieses Musters. So baust du ein neues Artefakt (Kalender, Canvas, Formular, Inventory …):

## 1. Store definieren

`src/tools/<name>/store.ts`

```ts
export interface Inventory {
  version: number;
  items: Array<{ id: string; name: string; count: number }>;
}

export interface InventoryStore {
  load(): Promise<Inventory>;
  save(state: Inventory): Promise<void>;
}
```

- Browser: `OpfsBoardStore`-Muster (OPFS) oder `MemoryBoardStore`.
- Node-stdio-Host: `MemoryBoardStore` reicht für Tests und Desktop-Clients.

## 2. Tools definieren — die Logik gehört hier hin

`src/tools/<name>/tools.ts`

```ts
import { z } from "zod";
import { defineTool, type AnyTool } from "../../core/tool";

export function createInventoryTools(store: InventoryStore): AnyTool[] {
  return [
    defineTool({
      name: "inventory_list",
      title: "Inventar lesen",
      description: "Gibt den aktuellen Zustand zurück. Vor Änderungen aufrufen.",
      inputSchema: z.object({}),
      annotations: { readOnlyHint: true, idempotentHint: true },
      run: async () => store.load(),
    }),

    defineTool({
      name: "inventory_add",
      title: "Artikel anlegen",
      description: "Legt einen Artikel an. Menge muss >= 1 sein.",
      inputSchema: z.object({
        name: z.string().trim().min(1).max(80),
        count: z.number().int().min(1).max(10_000).default(1),
      }),
      annotations: { destructiveHint: false },
      run: async ({ name, count }) => {
        // Regeln, Limits, Validierung: HIER, nicht im Modell und nicht in der UI.
        const state = await store.load();
        state.items.push({ id: `ITEM-${state.items.length + 1}`, name, count });
        await store.save(state);
        return { message: `${name} angelegt.`, ...state };
      },
    }),
  ];
}
```

Regeln, die das Modell nicht umgehen kann (WIP-Limits, erlaubte Übergänge, Duplikate), gehören in `run`. Das Modell bekommt pro Runde genau eine Aktion und sieht das Ergebnis als `TOOL_RESULT`.

## 3. Registrieren

`src/tools/index.ts`

```ts
export function createLocalTools(store: BoardStore): AnyTool[] {
  return [...createBoardTools(store), ...createInventoryTools(inventoryStore), deviceReportTool];
}
```

Danach erscheint das Tool automatisch in:

- `tools/list` des Worker-MCP-Servers
- dem Agent-Prompt (Name + Beschreibung + JSON Schema)
- dem Tool-Katalog in der UI
- WebMCP (`document.modelContext`), falls verfügbar
- `scripts/mcp-stdio.ts` (wenn dieselbe Registry genutzt wird)

## 4. Renderer

Die UI ist nur ein Renderer für MCP-Zustand. Muster aus `src/main.ts`:

- `refreshX()` ruft das `*_list`-Tool und speichert das Ergebnis.
- Buttons rufen `*_add` / `*_move` / `*_delete` über `runBoardAction`-Muster auf.
- **Nie** direkt `innerHTML` mit Modell- oder Tool-Daten setzen — nur `textContent`/DOM-APIs.
- Schreibende Tools: `destructiveHint: true` → der Agent-Loop erzwingt den Bestätigungsdialog.

## 5. Tests

`tests/<name>.test.ts` nach Muster `tests/board.test.ts`:

- Regeln (Grenzfälle, Limits, verbotene Übergänge)
- Argumentvalidierung
- Agent-Loop-Integration mit `MockProvider` (siehe `tests/agent.test.ts`)

## Checkliste

- [ ] Logik im MCP-Tool, nicht im Modell-Prompt
- [ ] `inputSchema` per Zod, damit JSON Schema und Validierung synchron bleiben
- [ ] `readOnlyHint` / `destructiveHint` gesetzt
- [ ] Fehler als `isError`-Ergebnis, nicht als Exception, die den Loop killt
- [ ] UI rendert nur Zustand, ruft nur Tools
- [ ] Test für jede Regel
