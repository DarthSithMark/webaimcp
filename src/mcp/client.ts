import type { ToolDescriptor, ToolResult } from "../core/tool";
import { DEFAULT_PROTOCOL_VERSION, isResponse, type JsonRpcId, type JsonRpcMessage } from "./protocol";
import type { Transport } from "./port-transport";

interface InitializeResult {
  protocolVersion?: string;
  serverInfo?: { name?: string; version?: string };
  instructions?: string;
}

interface PendingRequest {
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

export type TrafficLogger = (direction: "out" | "in", message: JsonRpcMessage) => void;

export class McpClient {
  onTraffic?: TrafficLogger;
  protocolVersion: string = DEFAULT_PROTOCOL_VERSION;
  serverInfo?: { name?: string; version?: string };

  private nextId = 1;
  private readonly pending = new Map<JsonRpcId, PendingRequest>();

  constructor(
    private readonly transport: Transport,
    readonly label: string,
    onTraffic?: TrafficLogger,
  ) {
    this.onTraffic = onTraffic;
    transport.onmessage = (message) => this.handle(message);
    transport.onerror = (error) => this.failAll(error);
  }

  async connect(timeoutMs = 15_000): Promise<void> {
    const result = (await this.request(
      "initialize",
      {
        protocolVersion: DEFAULT_PROTOCOL_VERSION,
        capabilities: {},
        clientInfo: { name: "webaimcp-template", version: "0.1.0" },
      },
      timeoutMs,
    )) as InitializeResult | undefined;

    if (result?.protocolVersion) {
      this.protocolVersion = result.protocolVersion;
      this.transport.setProtocolVersion?.(result.protocolVersion);
    }
    this.serverInfo = result?.serverInfo;

    this.transport.send({
      jsonrpc: "2.0",
      method: "notifications/initialized",
    });
  }

  async listTools(timeoutMs = 20_000): Promise<ToolDescriptor[]> {
    const result = (await this.request("tools/list", {}, timeoutMs)) as { tools?: ToolDescriptor[] };
    return result?.tools ?? [];
  }

  async callTool(name: string, args: Record<string, unknown> = {}, timeoutMs = 60_000): Promise<ToolResult> {
    const result = (await this.request(
      "tools/call",
      { name, arguments: args },
      timeoutMs,
    )) as ToolResult | undefined;
    return result ?? { content: [], isError: true };
  }

  private request(method: string, params: unknown, timeoutMs: number): Promise<unknown> {
    const id = this.nextId++;
    const message: JsonRpcMessage = { jsonrpc: "2.0", id, method, params };

    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`${this.label}: timeout after ${timeoutMs} ms for ${method}`));
      }, timeoutMs);

      this.pending.set(id, { resolve, reject, timer });

      try {
        this.onTraffic?.("out", message);
        void Promise.resolve(this.transport.send(message)).catch((error: unknown) => {
          const pending = this.pending.get(id);
          if (!pending) return;
          clearTimeout(pending.timer);
          this.pending.delete(id);
          pending.reject(error instanceof Error ? error : new Error(String(error)));
        });
      } catch (error) {
        clearTimeout(timer);
        this.pending.delete(id);
        reject(error instanceof Error ? error : new Error(String(error)));
      }
    });
  }

  private handle(message: JsonRpcMessage): void {
    this.onTraffic?.("in", message);
    if (!isResponse(message)) return;

    const id = message.id;
    if (id === null || id === undefined) return;

    const pending = this.pending.get(id);
    if (!pending) return;

    clearTimeout(pending.timer);
    this.pending.delete(id);

    if (message.error) {
      pending.reject(new Error(`MCP ${message.error.code}: ${message.error.message}`));
      return;
    }
    pending.resolve(message.result);
  }

  private failAll(error: Error): void {
    for (const [id, pending] of this.pending) {
      clearTimeout(pending.timer);
      this.pending.delete(id);
      pending.reject(error);
    }
  }

  async close(): Promise<void> {
    this.failAll(new Error(`${this.label}: client closed`));
    await this.transport.close();
  }
}
