/**
 * Start SmartCRM on the dedicated local port 3100.
 * Never fall through to 3000/3001 — those ports are often another app.
 */
import { spawn } from "node:child_process";
import { createConnection } from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";

const PORT = 3100;
const ORIGIN = `http://127.0.0.1:${PORT}`;

function portInUse(port) {
  return new Promise((resolve) => {
    const socket = createConnection({ host: "127.0.0.1", port });
    socket.setTimeout(800);
    socket.on("connect", () => {
      socket.destroy();
      resolve(true);
    });
    socket.on("timeout", () => {
      socket.destroy();
      resolve(false);
    });
    socket.on("error", () => resolve(false));
  });
}

async function pageTitle() {
  try {
    const response = await fetch(`${ORIGIN}/auth/signin`, { redirect: "follow" });
    const html = await response.text();
    const match = html.match(/<title>([^<]+)<\/title>/i);
    return match?.[1]?.trim() || "";
  } catch {
    return "";
  }
}

function isSmartCrmTitle(title) {
  return /smartcrm/i.test(title);
}

const occupied = await portInUse(PORT);
if (occupied) {
  const title = await pageTitle();
  if (isSmartCrmTitle(title)) {
    console.log(`SmartCRM already running at http://localhost:${PORT}`);
    process.exit(0);
  }
  console.error(
    `Port ${PORT} is occupied by another app${title ? ` (${title})` : ""}. Stop that process, then rerun npm run dev.`,
  );
  process.exit(1);
}

const nextCli = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
  "node_modules",
  "next",
  "dist",
  "bin",
  "next",
);
const child = spawn(process.execPath, [nextCli, "dev", "-p", String(PORT)], {
  stdio: "inherit",
  env: {
    ...process.env,
    PORT: String(PORT),
  },
});

child.on("exit", (code) => process.exit(code ?? 1));
