/**
 * The log file. In the desktop app, errors, crashes and warnings from the
 * window are written to Furnature's log file next to the app's own messages:
 * on a Mac, ~/Library/Logs/app.furnature.desktop/furnature.log.
 * In a browser they only go to the console.
 */
import { isDesktop } from "./files";

export const LOG_PATH_MAC = "~/Library/Logs/app.furnature.desktop/furnature.log";

type Level = "error" | "warn" | "info";
let send: ((level: Level, msg: string) => void) | null = null;
const queue: [Level, string][] = [];

export function logLine(level: Level, msg: string) {
  if (send) send(level, msg);
  else if (isDesktop()) queue.push([level, msg]);
}

function describe(x: unknown): string {
  if (x instanceof Error) return `${x.name}: ${x.message}${x.stack ? `\n${x.stack}` : ""}`;
  if (typeof x === "string") return x;
  try {
    return JSON.stringify(x);
  } catch {
    return String(x);
  }
}

/** Send console errors, uncaught errors and failed promises to the log file. */
export function startLogging() {
  if (!isDesktop()) return;
  void import("@tauri-apps/plugin-log").then((log) => {
    send = (level, msg) => void log[level](msg).catch(() => {});
    for (const [l, m] of queue.splice(0)) send(l, m);
    send("info", `Window opened (${navigator.userAgent})`);
  });
  window.addEventListener("error", (e) => logLine("error", `Uncaught: ${describe(e.error ?? e.message)} at ${e.filename}:${e.lineno}`));
  window.addEventListener("unhandledrejection", (e) => logLine("error", `Unhandled promise: ${describe(e.reason)}`));
  for (const level of ["error", "warn"] as const) {
    const orig = console[level].bind(console);
    console[level] = (...args: unknown[]) => {
      orig(...args);
      logLine(level, args.map(describe).join(" "));
    };
  }
}
