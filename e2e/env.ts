import path from "path";

/**
 * Environment for a test run of the real app. Snapshots and the runtime file
 * go under the scratch root: without this they are written to the shared
 * folders of the person running the tests, next to their real backups.
 */
export function scratchEnv(root: string): Record<string, string> {
  return {
    ...(process.env as Record<string, string>),
    INDEXARC_ROOT: root,
    INDEXARC_EMERGENCY_DIR: path.join(root, "emergency"),
    INDEXARC_RUNTIME_FILE: path.join(root, "runtime.json"),
    ELECTRON_ENABLE_LOGGING: "0",
  };
}
