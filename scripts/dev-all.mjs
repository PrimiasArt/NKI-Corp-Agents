import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const tsxCli = path.join(rootDir, "node_modules", "tsx", "dist", "cli.mjs");
const viteBin = path.join(
  rootDir,
  "apps",
  "hub-web",
  "node_modules",
  "vite",
  "bin",
  "vite.js",
);

const processes = [];

function startService(name, color, args, cwd) {
  const child = spawn(process.execPath, args, {
    cwd,
    env: { ...process.env },
    stdio: ["ignore", "pipe", "pipe"],
  });

  const prefix = `\x1b[${color}m[${name}]\x1b[0m`;
  child.stdout.on("data", (chunk) => {
    for (const line of chunk.toString().split(/\r?\n/)) {
      if (line.trim()) console.log(`${prefix} ${line}`);
    }
  });
  child.stderr.on("data", (chunk) => {
    for (const line of chunk.toString().split(/\r?\n/)) {
      if (line.trim()) console.error(`${prefix} ${line}`);
    }
  });
  child.on("exit", (code) => {
    if (code !== 0 && code !== null) {
      console.error(`${prefix} dừng với mã thoát ${code}`);
    }
  });

  processes.push(child);
  return child;
}

console.log("🚀 Đang khởi động Hệ sinh thái NKI Corp Hub & NKI Agents...");

startService(
  "NKI-HUB",
  "36",
  [tsxCli, "watch", "src/index.ts"],
  path.join(rootDir, "apps", "hub-server"),
);

setTimeout(() => {
  startService(
    "NKI-AGENTS",
    "32",
    [tsxCli, "watch", "src/index.ts"],
    path.join(rootDir, "apps", "agents"),
  );
  startService("NKI-WEB", "35", [viteBin], path.join(rootDir, "apps", "hub-web"));
}, 1000);

function shutdown() {
  console.log("\n🛑 Đang tắt toàn bộ tiến trình NKI Corp & Agents...");
  for (const child of processes) {
    child.kill("SIGTERM");
  }
  process.exit(0);
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
