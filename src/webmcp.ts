import type { ToolAnnotations, ToolDescriptor, ToolResult } from "./core/tool";

interface WebMcpTool {
  name: string;
  title: string;
  description: string;
  inputSchema: Record<string, unknown>;
  annotations?: ToolAnnotations;
  execute: (args: unknown) => Promise<unknown>;
}

interface ModelContextLike {
  registerTool(tool: WebMcpTool): unknown;
}

export interface WebMcpResult {
  active: boolean;
  detail: string;
}

/**
 * Mirrors the local MCP tools into the browser's WebMCP surface when present.
 *
 * The API moved from navigator.modelContext to document.modelContext; both are
 * checked so the template works across Chrome versions. Without native support
 * this is a no-op (no polyfill is loaded by default).
 */
export function exposeToWebMCP(
  tools: ToolDescriptor[],
  call: (name: string, args: Record<string, unknown>) => Promise<ToolResult>,
): WebMcpResult {
  const documentContext = (document as unknown as { modelContext?: ModelContextLike }).modelContext;
  const navigatorContext = (navigator as unknown as { modelContext?: ModelContextLike }).modelContext;
  const modelContext = documentContext ?? navigatorContext;

  if (!modelContext || typeof modelContext.registerTool !== "function") {
    return { active: false, detail: "WebMCP nicht verfügbar" };
  }

  let registered = 0;
  for (const tool of tools) {
    try {
      modelContext.registerTool({
        name: tool.name,
        title: tool.title,
        description: tool.description,
        inputSchema: tool.inputSchema,
        annotations: tool.annotations,
        execute: async (args: unknown) => {
          const result = await call(tool.name, (args ?? {}) as Record<string, unknown>);
          return result.structuredContent ?? result.content.map((part) => part.text).join("\n");
        },
      });
      registered += 1;
    } catch (error) {
      console.warn(`WebMCP registration failed for ${tool.name}`, error);
    }
  }

  return {
    active: registered > 0,
    detail: registered > 0 ? `${registered} Tools registriert` : "Registrierung fehlgeschlagen",
  };
}
