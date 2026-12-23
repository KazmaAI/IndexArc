import type { VaultEntry } from "../../types";

export type CopySecretPick =
  | { kind: "match"; entry: VaultEntry }
  | { kind: "need-query" }
  | { kind: "none" }
  | { kind: "ambiguous"; count: number };

/**
 * Which secret the palette's "Copy Secret" command may put on the clipboard.
 * It copies only when the query points at one secret: an empty query, or a
 * query several secrets share, copies nothing.
 */
export function pickSecretToCopy(entries: VaultEntry[], query: string): CopySecretPick {
  const needle = query.trim().toLocaleLowerCase();
  if (!needle) return { kind: "need-query" };
  const secrets = entries.filter((entry) => entry.family === "secret" || entry.family === "unknown");
  const exact = secrets.filter((entry) => (entry.name || "").toLocaleLowerCase() === needle);
  if (exact.length === 1) return { kind: "match", entry: exact[0] };
  const matches = secrets.filter((entry) =>
    `${entry.name || ""} ${entry.type || ""} ${(entry.labels || []).join(" ")}`.toLocaleLowerCase().includes(needle),
  );
  if (matches.length === 1) return { kind: "match", entry: matches[0] };
  if (matches.length === 0) return { kind: "none" };
  return { kind: "ambiguous", count: matches.length };
}
