import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { MARKETING_AGENTS } from "../departments/marketing.js";
import { OPERATIONS_AGENTS } from "../departments/operations.js";
import type { AgentDefinition } from "./types.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CUSTOM_AGENTS_DIR = path.resolve(__dirname, "../custom-agents");

export async function loadAllAgentDefinitions(): Promise<
  Map<string, AgentDefinition>
> {
  const registry = new Map<string, AgentDefinition>();

  for (const agent of [...MARKETING_AGENTS, ...OPERATIONS_AGENTS]) {
    registry.set(agent.slug, agent);
  }

  if (fs.existsSync(CUSTOM_AGENTS_DIR)) {
    const files = fs
      .readdirSync(CUSTOM_AGENTS_DIR)
      .filter((f) => (f.endsWith(".ts") || f.endsWith(".js")) && !f.startsWith("_"));

    for (const file of files) {
      try {
        const fullPath = path.join(CUSTOM_AGENTS_DIR, file);
        const mod = (await import(pathToFileURL(fullPath).href)) as {
          default?: AgentDefinition;
          agent?: AgentDefinition;
        };
        const customAgent = mod.default ?? mod.agent;
        if (customAgent?.slug) {
          registry.set(customAgent.slug, customAgent);
        }
      } catch (err) {
        console.error(`[NKI-AGENTS] Không thể nạp custom agent ${file}:`, err);
      }
    }
  }

  return registry;
}
