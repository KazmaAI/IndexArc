// `npm start`: run the built server in production mode on every platform.
// (`node --env NAME=value` is not a Node option, and inline `NAME=value cmd`
// does not work in cmd.exe.) An explicit NODE_ENV from the caller is kept.
"use strict";
const path = require("path");

if (!process.env.NODE_ENV) process.env.NODE_ENV = "production";
require(path.join(__dirname, "..", "dist", "server.cjs"));
