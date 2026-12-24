## KeePass import and other fixes from the code scan (2026-12-24)

**Everyone** · Importing a KeePass XML file could lose a login's password when an earlier field of that login, such as Notes, was empty: the password was saved as readable text in a note. It is now saved as a secret. If you imported from KeePass before, check those entries and import again if a password is missing. Editing a saved note no longer joins its lines together, shows codes such as `&amp;`, or removes text between `<` and `>`. Code that contains backticks exports to Markdown correctly.

**Developer** · Import and HTML-to-text scans are linear (`server/scanText.ts`), so a crafted file cannot block the server. The emergency snapshot check copies into a new private folder. A log message prints as one console line.
