## Updates keep every emergency backup (2026-12-24)

**Everyone** · Installing an update deleted one of the three places where emergency backups are kept (the `emergency` folder inside the default install folder). The vault and the other two places were not affected. Updates and uninstalls now keep it.

**Developer** · Setup moves the folder aside before it runs the older version's uninstaller, which still deletes it. End-to-end tests no longer write test snapshots into the real backup folders of the person running them.
