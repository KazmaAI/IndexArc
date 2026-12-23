export interface LexiconSource {
  apps?: string[];
  envKeys?: string[];
  tags?: string[];
  noteTitles?: string[];
}

function tokensOf(value: string): string[] {
  return value.split(/[^0-9A-Za-z_\u0600-\u06FF]+/).map((part) => part.trim()).filter((part) => part.length > 1);
}

/** In-memory project words. Cleared completely when the vault locks. */
export class VaultLexicon {
  private readonly words = new Set<string>();

  hydrate(source: LexiconSource): void {
    this.words.clear();
    for (const value of [...(source.apps || []), ...(source.envKeys || []), ...(source.tags || []), ...(source.noteTitles || [])]) {
      for (const token of tokensOf(value)) this.words.add(token.toLocaleLowerCase());
    }
  }

  clear(): void {
    this.words.clear();
  }

  size(): number {
    return this.words.size;
  }

  has(word: string): boolean {
    return this.words.has(word.toLocaleLowerCase());
  }

  complete(prefix: string): string[] {
    const needle = prefix.trim().toLocaleLowerCase();
    if (!needle) return [];
    return [...this.words].filter((word) => word.startsWith(needle)).sort((a, b) => a.localeCompare(b)).slice(0, 8);
  }
}

/**
 * The app's lexicon. The scratchpad fills it from the unlocked vault so the
 * spellchecker does not underline the user's own application names, key
 * names, labels and note titles; the lock path clears it.
 */
export const vaultLexicon = new VaultLexicon();
