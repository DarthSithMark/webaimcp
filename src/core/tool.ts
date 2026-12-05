import { z } from "zod";

export type JsonSchema = Record<string, unknown>;

export interface ToolResult {
  content: Array<{ type: "text"; text: string }>;
  structuredContent?: unknown;
  isError: boolean;
}

export interface ToolAnnotations {
  title?: string;
  readOnlyHint?: boolean;
  destructiveHint?: boolean;
  idempotentHint?: boolean;
}

export interface ToolDefinition<Schema extends z.ZodType = z.ZodType> {
  name: string;
  title: string;
  description: string;
  inputSchema: Schema;
  annotations?: ToolAnnotations;
  run: (args: z.infer<Schema>) => Promise<unknown>;
}

// The registry stores heterogeneous schemas; `any` is confined to this alias.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type AnyTool = ToolDefinition<any>;

export interface ToolDescriptor {
  name: string;
  title: string;
  description: string;
  inputSchema: JsonSchema;
  annotations?: ToolAnnotations;
}

export function defineTool<Schema extends z.ZodType>(tool: ToolDefinition<Schema>): ToolDefinition<Schema> {
  return tool;
}

export function describeTool(tool: AnyTool): ToolDescriptor {
  return {
    name: tool.name,
    title: tool.title,
    description: tool.description,
    inputSchema: z.toJSONSchema(tool.inputSchema, { io: "input" }) as JsonSchema,
    annotations: tool.annotations,
  };
}

export class ToolRegistry {
  private readonly tools = new Map<string, AnyTool>();

  constructor(tools: AnyTool[]) {
    for (const tool of tools) {
      if (this.tools.has(tool.name)) {
        throw new Error(`Duplicate tool name: ${tool.name}`);
      }
      this.tools.set(tool.name, tool);
    }
  }

  list(): ToolDescriptor[] {
    return [...this.tools.values()].map(describeTool);
  }

  has(name: string): boolean {
    return this.tools.has(name);
  }

  async call(name: string, args: unknown): Promise<ToolResult> {
    const tool = this.tools.get(name);
    if (!tool) {
      return errorResult(`Unknown tool: ${name}`);
    }

    const parsed = tool.inputSchema.safeParse(args ?? {});
    if (!parsed.success) {
      const detail = parsed.error.issues
        .map((issue: { path: Array<string | number>; message: string }) => {
          return `${issue.path.join(".") || "(root)"}: ${issue.message}`;
        })
        .join("; ");
      return errorResult(`Invalid arguments for ${name}: ${detail}`);
    }

    try {
      const output = await tool.run(parsed.data);
      const text = typeof output === "string" ? output : JSON.stringify(output);
      return {
        content: [{ type: "text", text }],
        structuredContent: output,
        isError: false,
      };
    } catch (error) {
      return errorResult(error instanceof Error ? error.message : String(error));
    }
  }
}

function errorResult(message: string): ToolResult {
  return { content: [{ type: "text", text: message }], isError: true };
}
