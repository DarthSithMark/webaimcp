import {
  renderSystem,
  type GenerateRequest,
  type LlmProvider,
  type Progress,
  type ProviderAvailability,
} from "./provider";

interface LanguageModelSession {
  prompt(input: string, options?: { responseConstraint?: unknown }): Promise<string>;
  destroy?(): void;
}

interface LanguageModelStatic {
  availability(): Promise<string>;
  create(options: unknown): Promise<LanguageModelSession>;
}

/**
 * Chrome's built-in Prompt API (Gemini Nano). No download, but desktop Chrome
 * only and availability depends on the device. Optional accelerator.
 */
export class ChromePromptProvider implements LlmProvider {
  readonly id = "chrome";
  readonly label = "Chrome Prompt API (Gemini Nano)";
  readonly requiresDownload = false;

  private get api(): LanguageModelStatic | undefined {
    return (globalThis as unknown as { LanguageModel?: LanguageModelStatic }).LanguageModel;
  }

  async availability(): Promise<ProviderAvailability> {
    const api = this.api;
    if (!api) {
      return { available: false, detail: "LanguageModel-API nicht vorhanden (Chrome Desktop nötig)." };
    }
    try {
      const status = await api.availability();
      return {
        available: status !== "unavailable" && status !== "no",
        detail: `Gemini Nano: ${status}`,
      };
    } catch (error) {
      return { available: false, detail: String(error) };
    }
  }

  async load(onProgress: (progress: Progress) => void): Promise<void> {
    const api = this.api;
    if (!api) throw new Error("Chrome Prompt API nicht verfügbar.");
    onProgress({ text: "Gemini Nano ist im Browser integriert – kein Download.", progress: 1 });
  }

  async generate(request: GenerateRequest): Promise<string> {
    const api = this.api;
    if (!api) throw new Error("Chrome Prompt API nicht verfügbar.");

    const transcript = request.messages
      .map((message) => `${message.role.toUpperCase()}: ${message.content}`)
      .join("\n\n");

    const session = await api.create({
      initialPrompts: [{ role: "system", value: renderSystem(request) }],
      temperature: 0.1,
      topK: 1,
    });

    try {
      return await session.prompt(transcript, { responseConstraint: request.schema.schema });
    } finally {
      session.destroy?.();
    }
  }
}
