import { useState } from "react";
import type { NoteRef } from "./wikilinks";
import { useDebouncedBacklinks } from "./useDebouncedBacklinks";

export function BacklinksPanel({
  notes,
  title,
  onOpen,
  label,
}: {
  notes: NoteRef[];
  title: string;
  onOpen: (title: string) => void;
  /** Translated heading with a `{count}` placeholder. */
  label?: string;
}) {
  const [open, setOpen] = useState(true);
  const links = useDebouncedBacklinks(notes, title, open);
  return (
    <section>
      <button type="button" onClick={() => setOpen((value) => !value)} aria-expanded={open}>
        {(label || "Backlinks ({count})").replace("{count}", String(links.length))}
      </button>
      {open && (
        <ul>
          {links.map((link) => (
            <li key={link}>
              <button type="button" onClick={() => onOpen(link)}>{link}</button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
