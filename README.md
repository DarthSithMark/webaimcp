# WebAIMCP

Ein Template für **Browser-KI ohne Backend**: Ein schlankes Modell läuft lokal im Tab, die Fachlogik steckt in MCP-Tools, und die Webseite ist nur noch ein Renderer für interaktive Artefakte.

Enthalten:

- **In-Tab-MCP-Server** in einem Web Worker, verbunden über `MessageChannel` (JSON-RPC 2.0).
- **Remote-MCP** gegen den öffentlichen **Microsoft Learn MCP Server** (`https://learn.microsoft.com/api/mcp`) – CORS `*`, Streamable HTTP + SSE, kein Auth.
- **Drei Provider**: deterministischer Mock (sofort, ohne Download), WebLLM/WebGPU, Chrome Prompt API.
- **Research-Board-Artefakt**, dessen Regeln und Zustand vollständig im MCP-Server liegen.
- **Node.js** für Build, Tests und einen optionalen stdio-MCP-Host derselben Tools.
- **WebMCP-Adapter** für `document.modelContext` (Chrome Origin Trial), ohne harte Abhängigkeit.

---

## Quick start

```bash
npm install
npm run dev
```

Öffne die angezeigte URL. Der **Mock-Provider** ist sofort einsatzbereit – kein Modell-Download. Probiere:

```
Erstelle eine Karte: WebMCP testen
Verschiebe CARD-1 nach doing
Suche nach MCP Streamable HTTP
Zeig das Board
```

Für ein echtes Modell im Header **WebLLM (WebGPU)** wählen und **Laden** klicken. Das 1,5B-Modell ist ~1 GB; 3B ist besser im Planen, braucht aber mehr VRAM.

```bash
npm test        # 15 Tests, inkl. Agent-Loop und Board-Regeln
npm run build   # Typecheck + statischer Build nach dist/
npm run demo        # Headless-Demo: Agent-Loop, regelbasiert, offline
npm run demo:live   # dieselbe Demo, aber Docs-Suche trifft den echten Microsoft-Learn-MCP
npm run mcp:probe  # echte Verbindung zum Microsoft-Learn-MCP prüfen
```

---

## Demo

Drei Demo-Zugänge, alle über denselben Agent-Loop:

| Zugang | Befehl / Klick | Modell | Netzwerk |
|---|---|---|---|
| Headless offline | `npm run demo` | Mock (deterministisch) | nein |
| Headless live | `npm run demo:live` | Mock | nur Microsoft Learn |
| Browser | **Demo**-Button im Chat-Header oder `?demo=1` | aktuell gewählter Provider | nur Microsoft Learn |

Der Browser-Demo-Button spielt dieses Skript durch denselben Loop, den auch ein Mensch nutzen würde:

1. `Erstelle eine Karte: WebMCP Template testen`
2. `Suche nach MCP Streamable HTTP` → echte Docs-Suche → Karte mit URL
3. `Verschiebe CARD-1 nach doing`
4. `Zeig das Board`

Mit geladenem WebLLM-Modell laufen dieselngen Prompts durch das echte Modell — die Fachlogik im MCP bleibt identisch. Das ist der Test der These „schlankes Modell, reiche Tools".

---

## Basis verwenden

Die Basis ist generisch: **Store → Tools → Renderer → Tests**. Das Research Board ist nur eine Instanz.

**Behalten** (das ist die Basis):

- `src/core/` — Tool-Definition, Zod → JSON Schema, Registry
- `src/mcp/` — Protokoll, Client, Transports, Worker-Server
- `src/llm/` — Provider-Interface + drei Provider
- `src/agent/` — Aktions-Schema, Loop, Repair, Confirm
- `src/webmcp.ts` — Browser-Interop

**Ersetzen** (dein Projekt):

- `src/tools/` — deine Fachlogik als MCP-Tools
- `src/main.ts` + `index.html` — dein Renderer
- `scripts/mcp-stdio.ts` — optional: deine Tools für Desktop-Clients

Anleitung pro Artefakt: [docs/new-artifact.md](docs/new-artifact.md). Kurzfassung:

```bash
# 1. Tools definieren (Zod-Schema + run)  → src/tools/mein-artefakt/
# 2. in createLocalTools() registrieren
# 3. Renderer in main.ts: nur Tools aufrufen, nur textContent setzen
# 4. Tests nach tests/board.test.ts-Muster
```

---

## Architektur

```
┌──────────────────────────── Browser-Tab (eine Origin) ────────────────────────────┐
│                                                                                   │
│  Main Thread                                                                      │
│  ├─ Chat-UI · Board-Renderer · Confirm-Dialog                                     │
│  ├─ AgentSession (Plan → Tool → Observe, max. 6 Schritte)                         │
│  ├─ WebMCP-Adapter ──► document.modelContext.registerTool()      [optional]        │
│  │                                                                                │
│  │  MessagePort (JSON-RPC 2.0 / MCP)                                              │
│  ├──────────────► MCP-Server-Worker                                               │
│  │                  ├─ board_get / board_add_card / board_move_card               │
│  │                  ├─ board_update_card / board_delete_card / board_clear        │
│  │                  └─ device_report                     (OPFS, WebGPU, Storage)   │
│  │                                                                                │
│  └──────────────► LLM-Worker (WebLLM, WebGPU)                                     │
│                                                                                   │
│  Remote: https://learn.microsoft.com/api/mcp  ◄── Streamable HTTP + SSE           │
│          microsoft_docs_search · microsoft_code_sample_search · microsoft_docs_fetch│
└───────────────────────────────────────────────────────────────────────────────────┘
          Statisches Hosting reicht. Kein API-Backend, keine Keys, keine DB.
```

### Warum ein MCP-Server im Worker?

MCP schreibt JSON-RPC 2.0 und die Methoden `tools/list` / `tools/call` vor, nicht den Transport. Ein Worker ist ein eigener Ausführungskontext; ein `MessagePort` ist ein gültiger Custom Transport. Damit ist der Worker ein vollwertiger MCP-Server – ohne Netzwerk, ohne Serverprozess.

Der Server versteht die Revisionen **2026-07-28** (stateless) und **2025-06-18** (mit `initialize`). Der Client handelt die Version aus.

### Warum Microsoft Learn als Remote-MCP?

Weil es der einfachste echte MCP-Server ist, der direkt aus dem Browser funktioniert:

- `Access-Control-Allow-Origin: *`
- `Access-Control-Allow-Headers: content-type, accept, mcp-protocol-version, mcp-session-id`
- Streamable HTTP, Antworten als `text/event-stream`
- keine Session-ID nötig, kein Token

Der Transport parst SSE und dispatcht JSON-RPC-Nachrichten nach `id`. Verifiziert mit `npm run mcp:probe`:

```
Connected: Microsoft Learn MCP Server · protocol 2025-06-18
- microsoft_docs_search
- microsoft_code_sample_search
- microsoft_docs_fetch
Call ok: 20784 chars returned
```

---

## Das Artefakt-Muster

Der entscheidende Punkt: **Logik gehört ins MCP, nicht ins Modell und nicht in die UI.**

```ts
// src/tools/board/tools.ts
run: async ({ id, column }) =>
  mutate((board) => {
    const card = findCard(board, id);
    if (card.column === "backlog" && column === "done") {
      throw new Error(`Regelverstoß: ${id} darf nicht direkt nach "done".`);
    }
    if (column === "doing" && count(board, "doing") >= 3) {
      throw new Error("WIP-Limit erreicht: höchstens 3 Karten in doing.");
    }
    card.column = column;
    return `Karte ${id} nach "${column}" verschoben.`;
  }),
```

- Die UI ruft `board_move_card` auf.
- Der Agent ruft `board_move_card` auf.
- Beide bekommen dieselben Regeln, dieselben Fehler, dieselbe Persistenz.
- Das Modell bekommt vor jeder Runde einen kompakten Board-Snapshot als Kontext und darf genau **eine** Aktion vorschlagen.

Damit ist das Modell austauschbar: Mock, 1,5B, 3B oder Gemini Nano – die Fachlogik bleibt identisch.

---

## Provider

| Provider | Download | Tool-Calling | Einsatz |
|---|---|---|---|
| `MockProvider` | – | deterministisch | Entwicklung, Tests, Demo ohne GPU |
| `WebLlmProvider` | 1–2,5 GB | JSON-Schema-constrained | Standard für echte Inferenz |
| `ChromePromptProvider` | – | `responseConstraint` | Chrome Desktop, geräteabhängig |

Der Agent-Loop ist provider-agnostisch. Er erzeugt ein Aktionsschema:

```json
{
  "thought": "kurz",
  "type": "tool",
  "tool": "board_add_card",
  "args": { "title": "…" }
}
```

WebLLM bekommt dieses Schema als `response_format: { type: "json_object", schema }`, Chrome als `responseConstraint`. Der Mock liefert dasselbe Format regelbasiert. Bei ungültigem JSON gibt es maximal zwei Repair-Runden, danach einen sauberen Abbruch.

**Modellwahl:** 1,5B reicht für „ein Tool pro Runde". Für mehrstufige Pläne 3B nehmen oder die Anzahl der Tools klein halten. Bei mehr als ~5 Tools sinkt die Trefferquote kleiner Modelle deutlich.

---

## Ein Tool hinzufügen

```ts
// src/tools/mein-tool.ts
import { z } from "zod";
import { defineTool } from "../core/tool";

export const meinTool = defineTool({
  name: "mein_tool",
  title: "Mein Tool",
  description: "Was das Tool tut. Kurz halten – der Text geht in den Prompt.",
  inputSchema: z.object({
    text: z.string().min(1).max(200),
  }),
  annotations: { readOnlyHint: true, idempotentHint: true },
  run: async ({ text }) => {
    return { length: text.length };
  },
});
```

Dann in `src/tools/index.ts` registrieren:

```ts
return [...createBoardTools(store), deviceReportTool, meinTool];
```

Automatisch passiert danach:

1. `tools/list` liefert das Tool samt JSON Schema.
2. Der Agent-Prompt enthält Name, Beschreibung und Schema.
3. Der Tool-Katalog in der UI zeigt es an.
4. WebMCP registriert es, falls verfügbar.
5. Der Node-stdio-Host kann es ebenfalls nutzen, wenn er dieselbe Registry verwendet.

Für schreibende Tools `destructiveHint: true` setzen – dann erzwingt der Loop einen Bestätigungsdialog, unabhängig davon, was das Modell behauptet.

---

## Node.js: Build, Test, stdio-Host

Node ist **kein Runtime-Server** der Web-App. Es dient nur zum Bauen, Testen und optional als Host für Desktop-MCP-Clients.

```bash
npm run mcp:stdio
```

Der Script `scripts/mcp-stdio.ts` nimmt dieselbe `ToolRegistry` wie der Browser, ersetzt nur den OPFS-Store durch `MemoryBoardStore` und spricht stdio. Beispiel für einen Desktop-Client:

```json
{
  "mcpServers": {
    "webaimcp-board": {
      "command": "npx",
      "args": ["tsx", "/absolute/path/to/webaimcp/scripts/mcp-stdio.ts"]
    }
  }
}
```

Damit ist dieselbe Fachlogik in zwei Hosts verfügbar: Browser-Worker und Node-Prozess.

---

## Tests

```bash
npm test
```

Abgedeckt:

- Board-Regeln: Backlog → Done verboten, WIP-Limit 3, Move-Kette, Delete, Argumentvalidierung.
- Aktionsparser: Fences, unbekannte Tools, fehlende Antwort, ungültiges JSON.
- Agent-Loop: Docs-Suche → Karte anlegen → Final Answer; MCP-Fehler werden als `TOOL_RESULT … ERROR:` zurückgespielt.
- Schema-Generierung aus Zod.

Die Tests laufen ohne Netzwerk. `npm run mcp:probe` ist der optionale Live-Check gegen Microsoft Learn.

---

## Sicherheit und Grenzen

- **Keine Secrets.** Es gibt kein Backend, keine API-Keys, keine Tokens.
- **Prompt Injection** aus Tool-Ergebnissen ist real: Ergebnisse werden als Daten delimitiert, schreibende Tools brauchen eine Nutzerbestätigung.
- **Tool-Allowlist** ist im Worker kompiliert. Das Modell kann keine Tools erfinden; unbekannte Namen werden abgelehnt.
- **Argumente** werden per Zod validiert, bevor Tool-Code läuft.
- **CSP-Vorschlag** für Produktion:

  ```
  default-src 'self';
  script-src 'self' 'wasm-unsafe-eval';
  worker-src 'self' blob:;
  connect-src 'self' https://learn.microsoft.com https://cdn.jsdelivr.net https://storage.googleapis.com;
  img-src 'self' data: blob:;
  ```

- **WebGPU** ist für WebLLM Pflicht. Ohne WebGPU bleibt Mock oder Chrome Prompt API.
- **Erstladung** des Modells ist groß (1–2,5 GB). WebLLM cached pro Origin; für Produktion zusätzlich `navigator.storage.persist()` und PWA-Installation einplanen.
- **Microsoft Learn** braucht Netzwerk. Der Rest des Templates funktioniert offline, sobald die App-Shell gecacht ist.
- **WebMCP** ist ein W3C-Draft und in Chrome nur per Origin Trial/Flag verfügbar. Der In-Tab-MCP-Pfad ist der stabile Kern.
- **CORS** ist eine harte Grenze: Ein Remote-MCP ohne CORS-Header ist aus dem Browser nicht erreichbar.
- Das WebLLM-Bundle ist ein ~6 MB großer, **lazy** geladener Chunk. Er wird erst beim Klick auf „Laden" geholt.

---

## Dateien

```
src/
  main.ts                     UI, Provider-Auswahl, Board-Renderer, Traffic-Log
  agent/
    action.ts                 Aktionsschema + Parser
    loop.ts                   Agent-State-Machine, Repair, Confirm
  core/tool.ts                defineTool, Zod → JSON Schema, Registry
  mcp/
    protocol.ts               JSON-RPC 2.0 + MCP-Revisionen
    client.ts                 Request/Response, Timeouts, Traffic-Hook
    port-transport.ts         MessagePort-Transport (Worker)
    http-transport.ts         Streamable HTTP + SSE
    server.worker.ts          In-Tab-MCP-Server
    connections.ts            local + Microsoft Learn
  llm/
    provider.ts               Provider-Interface
    mock.ts                   regelbasierter Provider
    webllm.ts                 WebLLM/WebGPU
    chrome.ts                 Chrome Prompt API
  tools/
    board/store.ts            Board-Typen, MemoryStore
    board/opfs-store.ts       OPFS-Persistenz
    board/tools.ts            Fachlogik + Regeln
    device.ts                 WebGPU/Storage-Report
  webmcp.ts                   document.modelContext-Adapter
scripts/
  demo.ts                   Headless-Demo (offline + --live gegen Microsoft Learn)
  mcp-stdio.ts              gleiche Tools über Node-stdio
  probe-learn.ts            Live-Check Microsoft Learn
docs/
  new-artifact.md           neues Artefakt auf der Basis bauen
tests/
  board.test.ts
  action.test.ts
  agent.test.ts
```

---

## Nächste Schritte

- **MCP Apps** (`ui://`) für Tool-Ergebnisse mit eigener UI.
- **iframe-Transport** für Drittanbieter-Tools mit eigener Origin.
- **PWA/Service Worker** für Offline-App-Shell und Modell-Cache-Status.
- **Mehr Artefakte**: Kalender, Canvas, Formular-Generator – jeweils mit der Logik im MCP.
- **Evals**: 20–30 Aufgaben pro Artefakt, Erfolgsquote und unzulässige Tool-Calls messen.

Der Kern bleibt gleich: **dünnes Modell, reiche Tools, Artefakt als Renderer.**
