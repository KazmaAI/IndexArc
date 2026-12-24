// Launch the installed KazVault against a throwaway data root (render tests).
const { spawn } = require("child_process");
const path = require("path");
const exe = path.join(process.env.USERPROFILE, ".IndexArc", "KazVault.exe");
const root = path.join(__dirname, "..", "tmp", "render-test");
const child = spawn(exe, [], {
  // Snapshots and the runtime file too, or they land next to the real ones.
  env: { ...process.env, INDEXARC_ROOT: root, INDEXARC_EMERGENCY_DIR: path.join(root, "emergency"), INDEXARC_RUNTIME_FILE: path.join(root, "runtime.json") },
  detached: true,
  stdio: "ignore",
});
child.unref();
console.log("launched pid", child.pid, "with INDEXARC_ROOT=tmp/render-test");
