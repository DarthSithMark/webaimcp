import { z } from "zod";
import { defineTool } from "../core/tool";

export const deviceReportTool = defineTool({
  name: "device_report",
  title: "Gerät und GPU prüfen",
  description:
    "Liest lokale Browser-Fähigkeiten: WebGPU-Adapter, Storage-Quota, CPU-Parallelität. Nützlich, um zu entscheiden, ob ein Modell lokal laufen kann.",
  inputSchema: z.object({}),
  annotations: { readOnlyHint: true, idempotentHint: true },
  run: async () => {
    const gpu = (navigator as unknown as { gpu?: GPU }).gpu;
    const adapter = gpu ? await gpu.requestAdapter() : null;
    const storage = (await navigator.storage?.estimate?.()) ?? null;
    const info = (adapter as unknown as { info?: { vendor?: string; architecture?: string } } | null)?.info;

    return {
      webgpu: Boolean(adapter),
      adapter: info ? { vendor: info.vendor ?? null, architecture: info.architecture ?? null } : null,
      hardwareConcurrency: navigator.hardwareConcurrency ?? null,
      deviceMemoryGb: (navigator as unknown as { deviceMemory?: number }).deviceMemory ?? null,
      storage: storage
        ? {
            usageMb: Math.round((storage.usage ?? 0) / 1_000_000),
            quotaMb: Math.round((storage.quota ?? 0) / 1_000_000),
          }
        : null,
    };
  },
});

interface GPU {
  requestAdapter(): Promise<unknown>;
}
