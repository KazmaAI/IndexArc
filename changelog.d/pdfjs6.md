## Load PDFs with matching workers (2026-12-20)

**Developer** · Release PDF.js 6 loading tasks and ship the matching viewer worker.

The viewer closes pending loads and ongoing renders. Folder scans continue using the worker shipped with pdf-parse.
