import { redactText } from "./diagnostics.js";

export interface SystemLog {
  time: string;
  type: string;
  message: string;
}

const systemLogs: SystemLog[] = [];
const MAX = 2000;

export function addLog(type: string, message: string) {
  const now = new Date();
  const safeMessage = redactText(String(message ?? ""));
  systemLogs.push({
    time: `${now.toLocaleDateString()} ${now.toLocaleTimeString()}`,
    type,
    message: safeMessage,
  });
  if (systemLogs.length > MAX) systemLogs.shift();
  // One event, one console line: a line break in a message (a file name, a
  // provider's reply) must not be able to look like a separate log entry.
  console.log(`[${type}] ${safeMessage}`.replace(/[\r\n\u2028\u2029]+/g, " "));
}

export function getLogs(): SystemLog[] {
  return [...systemLogs];
}
