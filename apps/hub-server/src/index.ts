import path from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";
import { createHubServer } from "./app.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(__dirname, "../../../.env") });

const port = Number(process.env.NKI_HUB_PORT ?? 3200);
const host = process.env.NKI_HUB_HOST ?? "127.0.0.1";
const dbPath =
  process.env.NKI_DB_PATH ??
  path.resolve(__dirname, "../../../data/nki-hub.sqlite");

const { server, core } = createHubServer({ dbPath });

server.listen(port, host, () => {
  console.log(
    `🏢 NKI Corp Hub đang hoạt động tại http://${host}:${port} (WS Agents: ws://${host}:${port}/ws/agents)`,
  );
});

function shutdown() {
  core.shutdown();
  server.close(() => process.exit(0));
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
