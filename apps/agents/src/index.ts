import path from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";
import { NkiAgentsWorker } from "./runtime/worker.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(__dirname, "../../../.env") });

const hubWsUrl =
  process.env.NKI_HUB_WS_URL ??
  `ws://${process.env.NKI_HUB_HOST ?? "127.0.0.1"}:${process.env.NKI_HUB_PORT ?? "3200"}/ws/agents`;
const hubSecret =
  process.env.NKI_HUB_SECRET ?? "nki-corp-internal-secret-change-me";

const worker = new NkiAgentsWorker({
  hubWsUrl,
  hubSecret,
});

void worker.start();

function shutdown() {
  worker.stop();
  process.exit(0);
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
