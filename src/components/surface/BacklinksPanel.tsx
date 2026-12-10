import { useState } from "react";
import type { NoteRef } from "./wikilinks";
import { useDebouncedBacklinks } from "./useDebouncedBacklinks";

export function BacklinksPanel({
  notes,
  title,
  onOpen,
}: {
  notes: NoteRef[];
  title: string;
  onOpen: (title: string) => void;
}) {
  const [open, setOpen] = useState(true);
  const links = useDebouncedBacklinks(notes, title, open);
  return (
    <section>
      <button type="button" onClick={() => setOpen((value) => !value)} aria-expanded={open}>
        Backlinks ({links.length})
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
