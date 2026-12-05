import type { MLCEngine } from "@mlc-ai/web-llm";
import {
  renderSystem,
  type GenerateRequest,
  type LlmProvider,
  type Progress,
  type ProviderAvailability,
} from "./provider";

export const DEFAULT_WEBLLM_MODEL = "Qwen2.5-1.5B-Instruct-q4f16_1-MLC";

export const WEBLLM_MODELS = [
  "Qwen2.5-1.5B-Instruct-q4f16_1-MLC",
  "Qwen2.5-3B-Instruct-q4f16_1-MLC",
  "Llama-3.2-1B-Instruct-q4f32_1-MLC",
  "Llama-3.2-3B-Instruct-q4f32_1-MLC",
];

export class WebLlmProvider implements LlmProvider {
  readonly id = "webllm";
  readonly label = "WebLLM (WebGPU)";
  readonly requiresDownload = true;

  private engine?: MLCEngine;

  constructor(private readonly modelId: string) {}

  async availability(): Promise<ProviderAvailability> {
    const gpu = (navigator as unknown as { gpu?: unknown }).gpu;
    if (!gpu) {
      return { available: false, detail: "WebGPU nicht verfügbar – Chrome/Edge oder Safari 26+ nötig." };
    }
    return { available: true, detail: `WebGPU bereit · ${this.modelId}` };
  }

  async load(onProgress: (progress: Progress) => void): Promise<void> {
    if (this.engine) {
      onProgress({ text: "Modell ist bereits geladen.", progress: 1 });
      return;
    }
    const { CreateMLCEngine } = await import("@mlc-ai/web-llm");
    this.engine = await CreateMLCEngine(this.modelId, {
      initProgressCallback: (report) => {
        onProgress({ text: report.text, progress: report.progress });
      },
    });
  }

  async generate(request: GenerateRequest): Promise<string> {
    if (!this.engine) throw new Error("WebLLM-Modell ist noch nicht geladen.");

    const completion = await this.engine.chat.completions.create({
      messages: [
        { role: "system", content: renderSystem(request) },
        ...request.messages.map((message) => ({ role: message.role, content: message.content })),
      ],
      temperature: 0.1,
      top_p: 0.9,
      max_tokens: 450,
      response_format: {
        type: "json_object",
        schema: JSON.stringify(request.schema.schema),
      },
    });

    const content = completion.choices[0]?.message?.content;
    return typeof content === "string" ? content : "";
  }

  async dispose(): Promise<void> {
    await this.engine?.unload();
    this.engine = undefined;
  }
}
