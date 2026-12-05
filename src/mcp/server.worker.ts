import { ToolRegistry } from "../core/tool";
import { createLocalTools } from "../tools";
import { OpfsBoardStore } from "../tools/board/opfs-store";
import {
  DEFAULT_PROTOCOL_VERSION,
  SUPPORTED_PROTOCOL_VERSIONS,
  isRequest,
  type JsonRpcId,
  type JsonRpcMessage,
} from "./protocol";

const registry = new ToolRegistry(createLocalTools(new OpfsBoardStore()));

interface WorkerScope {
  onmessage: ((event: MessageEvent) => void) | null;
  postMessage(message: unknown): void;
}

const scope = self as unknown as WorkerScope;

scope.onmessage = (event: MessageEvent) => {
  if (event.data?.type !== "connect") return;
  const port = event.ports[0];
  if (!port) return;

  port.onmessage = (messageEvent: MessageEvent<JsonRpcMessage>) => {
    void handle(port, messageEvent.data);
  };
  port.start();
};

function reply(port: MessagePort, id: JsonRpcId, result: unknown): void {
  port.postMessage({ jsonrpc: "2.0", id, result });
}

function replyError(port: MessagePort, id: JsonRpcId, code: number, message: string): void {
  port.postMessage({ jsonrpc: "2.0", id, error: { code, message } });
}

async function handle(port: MessagePort, message: JsonRpcMessage): Promise<void> {
  if (!message || (message as { jsonrpc?: string }).jsonrpc !== "2.0") return;
  // Notifications (e.g. notifications/initialized) need no response.
  if (!isRequest(message)) return;

  const { id, method, params } = message;

  try {
    switch (method) {
      case "initialize": {
        const requested = (params as { protocolVersion?: string } | undefined)?.protocolVersion;
        const protocolVersion =
          requested && (SUPPORTED_PROTOCOL_VERSIONS as readonly string[]).includes(requested)
            ? requested
            : DEFAULT_PROTOCOL_VERSION;

        reply(port, id, {
          protocolVersion,
          capabilities: { tools: { listChanged: false } },
          serverInfo: { name: "webaimcp-local", version: "0.1.0" },
          instructions:
            "Lokales Research Board. Die Board-Regeln liegen in den Tools: maximal 3 Karten in 'doing', kein direkter Sprung von 'backlog' nach 'done'.",
        });
        return;
      }

      case "ping":
        reply(port, id, {});
        return;

      case "tools/list":
        reply(port, id, { tools: registry.list() });
        return;

      case "tools/call": {
        const { name, arguments: args } = (params ?? {}) as {
          name?: string;
          arguments?: unknown;
        };
        if (!name) {
          replyError(port, id, -32602, "Missing tool name");
          return;
        }
        reply(port, id, await registry.call(name, args));
        return;
      }

      default:
        replyError(port, id, -32601, `Method not found: ${method}`);
    }
  } catch (error) {
    replyError(port, id, -32603, error instanceof Error ? error.message : String(error));
  }
}
