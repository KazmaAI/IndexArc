export interface NoteRef {
  title: string;
  content: string;
}

export const LINK_RE = /\[\[([^\[\]\n]+)\]\]/g;
export const normalizeTitle = (title: string): string => title.trim().toLocaleLowerCase();

function maskHtmlCode(content: string): string {
  return content
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, " ")
    .replace(/<pre\b[^>]*>[\s\S]*?<\/pre\s*>/gi, " ")
    .replace(/<code\b[^>]*>[\s\S]*?<\/code\s*>/gi, " ")
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/~~~[\s\S]*?~~~/g, " ")
    .replace(/`[^`\n]+`/g, " ");
}

export function parseWikilinks(markdown: string): string[] {
  const found: string[] = [];
  const content = maskHtmlCode(markdown);
  for (const match of content.matchAll(LINK_RE)) {
    const title = match[1].trim();
    if (title && !found.some((existing) => normalizeTitle(existing) === normalizeTitle(title))) found.push(title);
  }
  return found;
}

export function suggestTitles(titles: string[], query: string): string[] {
  const needle = normalizeTitle(query);
  const normalizedTitles = titles.map((title) => title.trim()).filter(Boolean);
  if (!needle) return normalizedTitles.slice(0, 8);
  return normalizedTitles.filter((title) => normalizeTitle(title).includes(needle)).slice(0, 8);
}

export function backlinksFor(notes: NoteRef[], title: string): string[] {
  const target = normalizeTitle(title);
  return notes
    .filter((note) => normalizeTitle(note.title) !== target)
    .filter((note) => parseWikilinks(note.content).some((link) => normalizeTitle(link) === target))
    .map((note) => note.title);
}
