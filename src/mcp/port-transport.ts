import type { JsonRpcMessage } from "./protocol";

export interface Transport {
  send(message: JsonRpcMessage): void | Promise<void>;
  onmessage?: (message: JsonRpcMessage) => void;
  onerror?: (error: Error) => void;
  close(): void | Promise<void>;
  setProtocolVersion?(version: string): void;
}

/** JSON-RPC over a MessagePort. The worker is a first-class MCP server. */
export class PortTransport implements Transport {
  onmessage?: (message: JsonRpcMessage) => void;
  onerror?: (error: Error) => void;

  constructor(private readonly port: MessagePort) {
    port.onmessage = (event: MessageEvent<JsonRpcMessage>) => this.onmessage?.(event.data);
    port.onmessageerror = () => this.onerror?.(new Error("MessagePort could not deserialize a message"));
    port.start();
  }

  send(message: JsonRpcMessage): void {
    this.port.postMessage(message);
  }

  close(): void {
    this.port.close();
  }
}
