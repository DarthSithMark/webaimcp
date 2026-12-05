import type { JsonRpcMessage } from "./protocol";
import type { Transport } from "./port-transport";

export interface HttpTransportOptions {
  url: string;
  /** Protocol revision sent before negotiation. */
  protocolVersion?: string;
  headers?: Record<string, string>;
}

/**
 * MCP Streamable HTTP transport.
 *
 * Works against servers that send either `application/json` or
 * `text/event-stream` responses, which is what the Microsoft Learn MCP server
 * does. CORS must allow the request headers (Learn allows `*`).
 */
export class StreamableHttpTransport implements Transport {
  onmessage?: (message: JsonRpcMessage) => void;
  onerror?: (error: Error) => void;

  private protocolVersion: string;
  private sessionId?: string;
  private readonly abort = new AbortController();

  constructor(private readonly options: HttpTransportOptions) {
    this.protocolVersion = options.protocolVersion ?? "2025-06-18";
  }

  setProtocolVersion(version: string): void {
    this.protocolVersion = version;
  }

  async send(message: JsonRpcMessage): Promise<void> {
    const headers: Record<string, string> = {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      "mcp-protocol-version": this.protocolVersion,
      ...this.options.headers,
    };
    if (this.sessionId) headers["mcp-session-id"] = this.sessionId;

    try {
      const response = await fetch(this.options.url, {
        method: "POST",
        headers,
        body: JSON.stringify(message),
        signal: this.abort.signal,
      });

      const sessionId = response.headers.get("mcp-session-id");
      if (sessionId) this.sessionId = sessionId;

      if (!response.ok) {
        const body = await response.text().catch(() => "");
        throw new Error(`MCP HTTP ${response.status} ${response.statusText}: ${body.slice(0, 300)}`);
      }

      if (response.status === 202 || response.status === 204) return;

      const contentType = response.headers.get("content-type") ?? "";
      if (contentType.includes("text/event-stream")) {
        await this.readEventStream(response);
        return;
      }
      if (contentType.includes("application/json")) {
        this.dispatch(await response.json());
        return;
      }

      const text = await response.text();
      if (text.trim()) {
        try {
          this.dispatch(JSON.parse(text));
        } catch {
          throw new Error(`Unexpected MCP response: ${text.slice(0, 300)}`);
        }
      }
    } catch (error) {
      if (this.abort.signal.aborted) return;
      this.onerror?.(error instanceof Error ? error : new Error(String(error)));
    }
  }

  private dispatch(payload: unknown): void {
    if (Array.isArray(payload)) {
      for (const item of payload) this.onmessage?.(item as JsonRpcMessage);
      return;
    }
    if (payload && typeof payload === "object") {
      this.onmessage?.(payload as JsonRpcMessage);
    }
  }

  private async readEventStream(response: Response): Promise<void> {
    if (!response.body) throw new Error("MCP response has no body");
    const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
    let buffer = "";

    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += value.replace(/\r\n/g, "\n");

        let boundary = buffer.indexOf("\n\n");
        while (boundary !== -1) {
          const block = buffer.slice(0, boundary);
          buffer = buffer.slice(boundary + 2);

          const data = block
            .split("\n")
            .filter((line) => line.startsWith("data:"))
            .map((line) => line.slice(5).trimStart())
            .join("\n");

          if (data) {
            try {
              this.dispatch(JSON.parse(data));
            } catch (error) {
              this.onerror?.(new Error(`Invalid SSE payload: ${String(error)}`));
            }
          }

          boundary = buffer.indexOf("\n\n");
        }
      }
    } finally {
      reader.releaseLock();
    }
  }

  close(): void {
    this.abort.abort();
  }
}
