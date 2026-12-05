import "./styles.css";
import { AgentSession, type AgentEvent } from "./agent/loop";
import type { ToolDescriptor, ToolResult } from "./core/tool";
import { ChromePromptProvider } from "./llm/chrome";
import { MockProvider } from "./llm/mock";
import type { LlmProvider } from "./llm/provider";
import { DEFAULT_WEBLLM_MODEL, WebLlmProvider } from "./llm/webllm";
import { McpClient } from "./mcp/client";
import { connectLocalMcp, connectMicrosoftLearn } from "./mcp/connections";
import type { JsonRpcMessage } from "./mcp/protocol";
import { COLUMNS, type Card, type Column } from "./tools/board/store";
import { exposeToWebMCP } from "./webmcp";

interface BoardSnapshot {
  version: number;
  counts: Record<Column, number>;
  cards: Card[];
}

type ToastKind = "ok" | "error";

const state = {
  local: undefined as McpClient | undefined,
  remote: undefined as McpClient | undefined,
  localTools: [] as ToolDescriptor[],
  remoteTools: [] as ToolDescriptor[],
  allTools: [] as ToolDescriptor[],
  routes: new Map<string, McpClient>(),
  provider: new MockProvider() as LlmProvider,
  session: undefined as AgentSession | undefined,
  board: null as BoardSnapshot | null,
  busy: false,
};

const initialEmpty = document.querySelector("#messages .empty")?.cloneNode(true) as HTMLElement | null;
let toastTimer: ReturnType<typeof setTimeout> | undefined;

function el<T extends HTMLElement>(id: string): T {
  const node = document.getElementById(id);
  if (!node) throw new Error(`Missing element #${id}`);
  return node as T;
}

/* ── Boot ─────────────────────────────────────────────────── */

async function boot(): Promise<void> {
  bindEvents();
  syncProviderFields();
  rebuildSession();
  setModelStatus("Mock bereit", "idle");

  await initLocal();
  void initRemote();

  if (new URLSearchParams(window.location.search).has("demo")) {
    void runDemo();
  }
}

async function initLocal(): Promise<void> {
  setChip("local", "local MCP", "busy", "startet…");
  try {
    const connection = await connectLocalMcp(logTraffic);
    state.local = connection.client;
    state.localTools = connection.tools;
    for (const tool of connection.tools) state.routes.set(tool.name, connection.client);

    setChip("local", "local MCP", "ok", `${connection.tools.length} Tools`);
    rebuildTools();
    registerWebMcp();
    await refreshBoard();
  } catch (error) {
    setChip("local", "local MCP", "error", short(error));
    toast(`Lokaler MCP-Worker fehlgeschlagen: ${short(error)}`, "error");
  }
}

async function initRemote(): Promise<void> {
  setChip("learn", "Microsoft Learn", "busy", "verbindet…");
  try {
    const connection = await connectMicrosoftLearn(logTraffic);
    state.remote = connection.client;
    state.remoteTools = connection.tools;
    for (const tool of connection.tools) {
      if (!state.routes.has(tool.name)) state.routes.set(tool.name, connection.client);
    }
    setChip("learn", "Microsoft Learn", "ok", `${connection.tools.length} Tools`);
    rebuildTools();
  } catch (error) {
    setChip("learn", "Microsoft Learn", "error", short(error));
  }
}

/* ── MCP wiring ───────────────────────────────────────────── */

function rebuildTools(): void {
  const seen = new Set<string>();
  const merged: ToolDescriptor[] = [];
  for (const tool of [...state.localTools, ...state.remoteTools]) {
    if (seen.has(tool.name)) continue;
    seen.add(tool.name);
    merged.push(tool);
  }
  state.allTools = merged;
  el("toolCount").textContent = String(merged.length);
  renderToolList();
}

async function callTool(name: string, args: Record<string, unknown>): Promise<ToolResult> {
  const client = state.routes.get(name);
  if (!client) {
    return {
      content: [{ type: "text", text: `Unbekanntes Tool: ${name}` }],
      isError: true,
    };
  }
  return client.callTool(name, args);
}

async function getContext(): Promise<unknown> {
  if (!state.local) return { board: null, mcp: { local: false, learn: Boolean(state.remote) } };
  const result = await state.local.callTool("board_get");
  return {
    board: result.structuredContent ?? null,
    mcp: { local: true, learn: Boolean(state.remote) },
  };
}

function rebuildSession(): void {
  state.session = new AgentSession({
    provider: state.provider,
    getTools: () => state.allTools,
    callTool,
    getContext,
    confirm: confirmTool,
    onEvent: renderEvent,
    maxSteps: 6,
    maxHistoryMessages: 12,
  });
}

function registerWebMcp(): void {
  if (!state.local || state.localTools.length === 0) return;
  const client = state.local;
  const result = exposeToWebMCP(state.localTools, (name, args) => client.callTool(name, args));
  setChip("webmcp", "WebMCP", result.active ? "ok" : "idle", result.detail);
}

/* ── Provider ─────────────────────────────────────────────── */

async function loadProvider(): Promise<void> {
  const kind = el<HTMLSelectElement>("providerSelect").value;
  const modelId = el<HTMLInputElement>("modelInput").value.trim() || DEFAULT_WEBLLM_MODEL;

  const next: LlmProvider =
    kind === "webllm"
      ? new WebLlmProvider(modelId)
      : kind === "chrome"
        ? new ChromePromptProvider()
        : new MockProvider();

  const availability = await next.availability();
  if (!availability.available) {
    setModelStatus(availability.detail, "error");
    toast(availability.detail, "error");
    return;
  }

  setLoadBusy(true);
  setModelStatus("lädt…", "busy");

  try {
    await next.load(({ text, progress }) => {
      setModelStatus(`${Math.round(progress * 100)} % · ${text}`, "busy");
    });

    await state.provider.dispose?.().catch(() => undefined);
    state.provider = next;
    rebuildSession();
    state.session?.reset();
    setModelStatus(`${next.label} bereit`, "ok");
    toast(`${next.label} geladen.`);
  } catch (error) {
    setModelStatus(short(error), "error");
    toast(`Laden fehlgeschlagen: ${short(error)}`, "error");
  } finally {
    setLoadBusy(false);
  }
}

function syncProviderFields(): void {
  const kind = el<HTMLSelectElement>("providerSelect").value;
  const modelField = document.querySelector<HTMLElement>(".model-field");
  if (modelField) modelField.hidden = kind !== "webllm";

  if (kind === "mock") setModelStatus("Mock bereit", "idle");
  else if (kind === "webllm") setModelStatus("WebGPU-Modell wählen, dann laden", "idle");
  else setModelStatus("Gemini Nano · Laden prüft Verfügbarkeit", "idle");
}

function setLoadBusy(busy: boolean): void {
  const button = el<HTMLButtonElement>("loadButton");
  button.disabled = busy;
  button.textContent = busy ? "Lädt…" : "Laden";
}

function setModelStatus(text: string, stateName: "idle" | "busy" | "ok" | "error"): void {
  const node = el<HTMLSpanElement>("modelStatus");
  node.textContent = text;
  node.dataset.state = stateName;
  node.title = text;
}

/* ── Chat ─────────────────────────────────────────────────── */

function renderEvent(event: AgentEvent): void {
  switch (event.type) {
    case "assistant":
      appendThought(event.text);
      break;
    case "tool":
      appendToolCall(event.name, event.args);
      break;
    case "tool-result":
      appendToolResult(event.name, event.result);
      if (event.name.startsWith("board_")) void refreshBoard();
      break;
    case "final":
      appendMessage("assistant", event.text);
      break;
    case "error":
      appendMessage("error", event.message);
      break;
    case "status":
      appendThought(event.text);
      break;
  }
}

async function onChatSubmit(event: SubmitEvent): Promise<void> {
  event.preventDefault();
  const input = el<HTMLTextAreaElement>("chatInput");
  const text = input.value.trim();
  if (!text || state.busy || !state.session) return;

  input.value = "";
  appendMessage("user", text);
  setChatBusy(true);

  try {
    await state.session.send(text);
  } catch (error) {
    appendMessage("error", short(error));
  } finally {
    setChatBusy(false);
  }
}

function setChatBusy(busy: boolean): void {
  state.busy = busy;
  el<HTMLButtonElement>("sendButton").disabled = busy;
  el<HTMLTextAreaElement>("chatInput").disabled = busy;
}

function clearEmpty(): void {
  document.querySelector("#messages .empty")?.remove();
}

function appendMessage(role: "user" | "assistant" | "error", text: string): void {
  clearEmpty();
  const message = document.createElement("div");
  message.className = `msg ${role}`;

  const label = document.createElement("span");
  label.className = "role";
  label.textContent = role === "assistant" ? "agent" : role;

  const body = document.createElement("div");
  body.className = "body";
  body.textContent = text;

  message.append(label, body);
  el("messages").append(message);
  scrollChat();
}

function appendThought(text: string): void {
  clearEmpty();
  const node = document.createElement("div");
  node.className = "thought";
  node.textContent = text;
  el("messages").append(node);
  scrollChat();
}

function appendToolCall(name: string, args: Record<string, unknown>): void {
  clearEmpty();
  const node = document.createElement("div");
  node.className = "toolcall";

  const label = document.createElement("div");
  const strong = document.createElement("span");
  strong.className = "name";
  strong.textContent = name;
  label.append("MCP call · ", strong);

  const pre = document.createElement("pre");
  pre.textContent = JSON.stringify(args, null, 2);

  node.append(label, pre);
  el("messages").append(node);
  scrollChat();
}

function appendToolResult(name: string, result: ToolResult): void {
  clearEmpty();
  const details = document.createElement("details");
  details.className = "toolresult";
  details.dataset.error = String(Boolean(result.isError));

  const summary = document.createElement("summary");
  summary.textContent = `${result.isError ? "Fehler" : "Ergebnis"} · ${name}`;

  const pre = document.createElement("pre");
  const payload = result.structuredContent ?? result.content.map((part) => part.text).join("\n");
  pre.textContent = truncate(typeof payload === "string" ? payload : JSON.stringify(payload, null, 2), 3_200);

  details.append(summary, pre);
  el("messages").append(details);
  scrollChat();
}

function scrollChat(): void {
  const messages = el("messages");
  messages.scrollTop = messages.scrollHeight;
}

function resetChat(): void {
  state.session?.reset();
  const messages = el("messages");
  messages.replaceChildren();
  if (initialEmpty) messages.append(initialEmpty.cloneNode(true));
  toast("Konversation zurückgesetzt.");
}

/* ── Board ────────────────────────────────────────────────── */

async function refreshBoard(): Promise<void> {
  if (!state.local) return;
  const result = await state.local.callTool("board_get");
  if (result.isError) {
    toast(toolText(result), "error");
    return;
  }
  state.board = result.structuredContent as BoardSnapshot;
  renderBoard();
}

async function runBoardAction(name: string, args: Record<string, unknown>): Promise<void> {
  if (!state.local) {
    toast("Lokaler MCP-Server nicht verbunden.", "error");
    return;
  }

  const result = await state.local.callTool(name, args);
  if (result.isError) {
    toast(toolText(result), "error");
    return;
  }

  const payload = result.structuredContent as (BoardSnapshot & { message?: string }) | undefined;
  if (payload && Array.isArray(payload.cards)) {
    state.board = payload;
    renderBoard();
  } else {
    await refreshBoard();
  }
  if (payload?.message) toast(payload.message);
}

function renderBoard(): void {
  const board = state.board;
  const counts = el("boardCounts");
  const container = el("board");
  counts.replaceChildren();
  container.replaceChildren();

  if (!board) {
    const empty = document.createElement("p");
    empty.className = "empty-column";
    empty.textContent = "Board nicht verbunden.";
    container.append(empty);
    return;
  }

  for (const column of COLUMNS) {
    const pill = document.createElement("span");
    pill.className = "count-pill";
    const strong = document.createElement("strong");
    strong.textContent = String(board.counts[column] ?? 0);
    pill.append(`${column} `, strong);
    counts.append(pill);
  }

  for (const column of COLUMNS) {
    const columnNode = document.createElement("div");
    columnNode.className = "column";
    columnNode.dataset.column = column;

    const head = document.createElement("div");
    head.className = "column-head";
    const name = document.createElement("span");
    name.textContent = column;
    const count = document.createElement("span");
    count.className = "n";
    count.textContent = String(board.cards.filter((card) => card.column === column).length);
    head.append(name, count);
    columnNode.append(head);

    const cards = board.cards.filter((card) => card.column === column);
    if (cards.length === 0) {
      const empty = document.createElement("div");
      empty.className = "empty-column";
      empty.textContent = "leer";
      columnNode.append(empty);
    } else {
      for (const card of cards) columnNode.append(renderCard(card));
    }

    container.append(columnNode);
  }
}

function renderCard(card: Card): HTMLElement {
  const node = document.createElement("article");
  node.className = "card";

  const top = document.createElement("div");
  top.className = "card-top";
  const id = document.createElement("span");
  id.className = "card-id";
  id.textContent = card.id;
  top.append(id);

  const title = document.createElement("div");
  title.className = "card-title";
  title.textContent = card.title;

  node.append(top, title);

  if (card.note.trim()) {
    const note = document.createElement("div");
    note.className = "card-note";
    note.textContent = card.note;
    note.title = card.note;
    node.append(note);
  }

  const actions = document.createElement("div");
  actions.className = "card-actions";

  const index = COLUMNS.indexOf(card.column);
  if (index > 0) {
    actions.append(
      iconButton("←", "Nach links verschieben", () => {
        void runBoardAction("board_move_card", { id: card.id, column: COLUMNS[index - 1] });
      }),
    );
  }
  if (index < COLUMNS.length - 1) {
    actions.append(
      iconButton("→", "Nach rechts verschieben", () => {
        void runBoardAction("board_move_card", { id: card.id, column: COLUMNS[index + 1] });
      }),
    );
  }

  actions.append(
    iconButton("✕", "Karte löschen", async () => {
      const tool = findTool("board_delete_card");
      if (!(await confirmTool(tool, { id: card.id }))) return;
      await runBoardAction("board_delete_card", { id: card.id });
    }, "del"),
  );

  node.append(actions);
  return node;
}

function iconButton(label: string, title: string, onClick: () => void, extraClass = ""): HTMLButtonElement {
  const button = document.createElement("button");
  button.type = "button";
  button.className = `icon-button ${extraClass}`.trim();
  button.textContent = label;
  button.title = title;
  button.setAttribute("aria-label", title);
  button.addEventListener("click", onClick);
  return button;
}

async function onCardSubmit(event: SubmitEvent): Promise<void> {
  event.preventDefault();
  const input = el<HTMLInputElement>("cardTitle");
  const title = input.value.trim();
  if (!title) {
    toast("Bitte einen Titel eingeben.", "error");
    return;
  }
  const column = el<HTMLSelectElement>("cardColumn").value as Column;
  input.value = "";
  await runBoardAction("board_add_card", { title, note: "", column });
}

async function clearBoard(): Promise<void> {
  if (!state.board || state.board.cards.length === 0) {
    toast("Das Board ist bereits leer.");
    return;
  }
  if (!(await confirmTool(findTool("board_clear"), {}))) return;
  await runBoardAction("board_clear", {});
}

function findTool(name: string): ToolDescriptor {
  return (
    state.allTools.find((tool) => tool.name === name) ?? {
      name,
      title: name,
      description: "",
      inputSchema: { type: "object" },
    }
  );
}

/* ── Confirmation ─────────────────────────────────────────── */

function confirmTool(tool: ToolDescriptor, args: Record<string, unknown>): Promise<boolean> {
  const dialog = el<HTMLDialogElement>("confirmDialog");
  if (dialog.open) dialog.close("cancel");

  el("confirmTitle").textContent = `${tool.title} ausführen?`;
  el("confirmText").textContent = tool.description || tool.name;
  el("confirmArgs").textContent = JSON.stringify(args, null, 2);

  return new Promise((resolve) => {
    dialog.onclose = () => {
      dialog.onclose = null;
      resolve(dialog.returnValue === "ok");
    };
    dialog.returnValue = "cancel";
    dialog.showModal();
  });
}

/* ── Tool list and traffic ────────────────────────────────── */

function renderToolList(): void {
  const list = el("toolList");
  list.replaceChildren();

  if (state.allTools.length === 0) {
    const empty = document.createElement("div");
    empty.className = "tool-row";
    empty.textContent = "Keine Tools verbunden.";
    list.append(empty);
    return;
  }

  for (const tool of state.allTools) {
    const row = document.createElement("div");
    row.className = "tool-row";

    const name = document.createElement("div");
    name.className = "tool-name";
    name.textContent = tool.name;

    const description = document.createElement("div");
    description.className = "tool-desc";
    description.textContent = tool.description.slice(0, 180);

    const flags = document.createElement("div");
    flags.className = "tool-flags";
    const annotations = tool.annotations ?? {};
    const parts = [
      annotations.readOnlyHint ? "read-only" : null,
      annotations.destructiveHint ? "destructive" : null,
      annotations.idempotentHint ? "idempotent" : null,
    ].filter(Boolean);
    flags.textContent = parts.length > 0 ? parts.join(" · ") : "—";

    row.append(name, description, flags);
    list.append(row);
  }
}

function logTraffic(direction: "out" | "in", message: JsonRpcMessage): void {
  const pre = el<HTMLPreElement>("log");
  const line = document.createElement("span");
  line.className = direction;
  line.textContent = `${direction === "out" ? "→" : "←"} ${truncate(JSON.stringify(message), 700)}\n`;
  pre.append(line);

  while (pre.childElementCount > 180) pre.firstElementChild?.remove();
  pre.scrollTop = pre.scrollHeight;
}

/* ── Chips, toast, helpers ────────────────────────────────── */

const chipNodes = new Map<string, HTMLElement>();

function setChip(key: string, label: string, stateName: "idle" | "busy" | "ok" | "error", detail: string): void {
  let chip = chipNodes.get(key);
  if (!chip) {
    chip = document.createElement("span");
    chip.className = "chip";
    el("mcpStatus").append(chip);
    chipNodes.set(key, chip);
  }
  chip.dataset.state = stateName;
  chip.textContent = detail ? `${label} · ${detail}` : label;
  chip.title = detail;
}

function toast(text: string, kind: ToastKind = "ok"): void {
  const node = el<HTMLDivElement>("toast");
  node.textContent = text;
  node.dataset.kind = kind;
  node.classList.add("visible");

  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => node.classList.remove("visible"), 3_200);
}

function toolText(result: ToolResult): string {
  return result.content.map((part) => part.text).join("\n") || "Unbekannter Tool-Fehler";
}

function short(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error);
  return truncate(text, 180);
}

function truncate(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max)}…`;
}

/* ── Events ───────────────────────────────────────────────── */

function bindEvents(): void {
  el("chatForm").addEventListener("submit", (event) => void onChatSubmit(event as SubmitEvent));
  el("cardForm").addEventListener("submit", (event) => void onCardSubmit(event as SubmitEvent));
  el("providerSelect").addEventListener("change", syncProviderFields);
  el("loadButton").addEventListener("click", () => void loadProvider());
  el("resetChat").addEventListener("click", resetChat);
  el("clearBoard").addEventListener("click", () => void clearBoard());

  const chatInput = el<HTMLTextAreaElement>("chatInput");
  chatInput.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      el<HTMLFormElement>("chatForm").requestSubmit();
    }
  });

  el("clearLog").addEventListener("click", (event) => {
    event.preventDefault();
    event.stopPropagation();
    el("log").replaceChildren();
  });

  el("demoButton").addEventListener("click", () => void runDemo());
}

/* ── Demo ─────────────────────────────────────────────────── */

const DEMO_PROMPTS = [
  "Erstelle eine Karte: WebMCP Template testen",
  "Suche nach MCP Streamable HTTP",
  "Verschiebe CARD-1 nach doing",
  "Zeig das Board",
];

/**
 * Runs a scripted conversation through the same agent loop a user would.
 * Works with any provider: the mock answers deterministically, a real model
 * gets the same prompts.
 */
async function runDemo(): Promise<void> {
  if (state.busy) return;
  const input = el<HTMLTextAreaElement>("chatInput");

  for (const prompt of DEMO_PROMPTS) {
    input.value = prompt;
    await onChatSubmit({ preventDefault() {} } as SubmitEvent);
  }
  toast("Demo durchgelaufen.");
}

void boot();
