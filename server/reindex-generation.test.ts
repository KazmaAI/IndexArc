import { describe, it, expect, vi } from "vitest";
import { DEFAULT_SETTINGS } from "./types.js";

// Audit 8.6: settings changing mid-reindex must queue ONE rerun with the
// newest settings instead of finishing in the old embedding space.
const embedModelsSeen: string[] = [];

vi.mock("./ai/providers.js", async (importOriginal) => {
  const orig = await importOriginal<typeof import("./ai/providers.js")>();
  return {
    ...orig,
    embedText: async (settings: any) => {
      embedModelsSeen.push(String(settings.ollama_embed_model));
      await new Promise((r) => setTimeout(r, 40));
      return [0.1, 0.2, 0.3];
    },
  };
});

import { reindexAllEntries } from "./services/vault.js";

const entry = (id: string) => ({
  id,
  name: `entry-${id}`,
  type: "api token",
  labels: [] as string[],
  type_aliases: [] as string[],
  value: `sk-${id}-value`,
  raw_fragment: "",
  notes: "",
  family: "secret",
  status: "saved",
  created_at: new Date().toISOString(),
  updated_at: new Date().toISOString(),
});

describe("reindexAllEntries generation rerun", () => {
  it("reruns with newest settings when they change mid-run", async () => {
    embedModelsSeen.length = 0;
    const store: any = {
      isLocked: () => false,
      listEntries: () => [entry("1"), entry("2")],
      upsertVector: () => {},
    };
    const s1 = { ...DEFAULT_SETTINGS, llm_provider_override: "heuristic" as const, ollama_embed_model: "model-one" };
    const s2 = { ...DEFAULT_SETTINGS, llm_provider_override: "heuristic" as const, ollama_embed_model: "model-two" };

    const p1 = reindexAllEntries(store, s1);
    const p2 = reindexAllEntries(store, s2);
    await Promise.all([p1, p2]);

    expect(embedModelsSeen).toEqual(["model-one", "model-one", "model-two", "model-two"]);
  });
});
