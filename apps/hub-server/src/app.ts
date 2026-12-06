import http from "node:http";
import express from "express";
import cors from "cors";
import { WebSocketServer } from "ws";
import {
  CATALOG_3D_MATERIALS,
  CATALOG_3D_PARTS,
  CATALOG_FNB_MENU,
  ESCALATION_GATES,
  loadAllKnowledgeDocs,
} from "@nki/knowledge";
import {
  ApprovalStatusSchema,
  CreateRoutineInputSchema,
  CreateTaskInputSchema,
  ResolveApprovalInputSchema,
  SendTaskMessageInputSchema,
} from "@nki/protocol";
import { HubDatabase } from "./db/database.js";
import { NkiHubCore } from "./hub-core.js";

export interface CreateHubServerOptions {
  dbPath?: string;
  hubSecret?: string;
}

export function createHubServer(options: CreateHubServerOptions = {}): {
  app: express.Express;
  server: http.Server;
  core: NkiHubCore;
  db: HubDatabase;
} {
  const dbPath = options.dbPath ?? process.env.NKI_DB_PATH ?? "./data/nki-hub.sqlite";
  const hubSecret =
    options.hubSecret ??
    process.env.NKI_HUB_SECRET ??
    "nki-corp-internal-secret-change-me";

  const db = new HubDatabase(dbPath);
  const core = new NkiHubCore(db, hubSecret);

  const app = express();
  app.use(cors());
  app.use(express.json({ limit: "2mb" }));

  app.get("/api/health", (_req, res) => {
    res.json({ status: "ok", service: "nki-corp-hub", time: new Date().toISOString() });
  });

  app.get("/api/overview", (_req, res) => {
    res.json(core.getOverview());
  });

  app.get("/api/catalog", (_req, res) => {
    res.json({
      materials3d: CATALOG_3D_MATERIALS,
      parts3d: CATALOG_3D_PARTS,
      fnbMenu: CATALOG_FNB_MENU,
      escalationGates: ESCALATION_GATES,
      knowledgeDocs: loadAllKnowledgeDocs(),
    });
  });

  app.get("/api/agents", (_req, res) => {
    res.json(db.listAgents());
  });

  app.get("/api/tasks", (req, res) => {
    const limit = Number(req.query.limit ?? 50);
    res.json(db.listTasks(Number.isFinite(limit) ? limit : 50));
  });

  app.post("/api/tasks", (req, res) => {
    const parsed = CreateTaskInputSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.flatten() });
      return;
    }
    const task = core.createAndDispatchTask(parsed.data);
    res.status(201).json(task);
  });

  app.get("/api/tasks/:id", (req, res) => {
    const task = db.getTask(req.params.id);
    if (!task) {
      res.status(404).json({ error: "Không tìm thấy công việc" });
      return;
    }
    res.json({
      task,
      messages: db.listTaskMessages(task.id),
      approvals: db.listApprovals().filter((a) => a.taskId === task.id),
    });
  });

  app.post("/api/tasks/:id/messages", (req, res) => {
    const parsed = SendTaskMessageInputSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.flatten() });
      return;
    }
    const updated = core.appendUserFollowUp(req.params.id, parsed.data.content);
    if (!updated) {
      res.status(404).json({ error: "Không tìm thấy công việc" });
      return;
    }
    res.json(updated);
  });

  app.get("/api/approvals", (req, res) => {
    const statusParam = req.query.status;
    if (typeof statusParam === "string" && statusParam.length > 0) {
      const parsed = ApprovalStatusSchema.safeParse(statusParam);
      if (!parsed.success) {
        res.status(400).json({ error: "Trạng thái lọc không hợp lệ" });
        return;
      }
      res.json(db.listApprovals(parsed.data));
      return;
    }
    res.json(db.listApprovals());
  });

  app.post("/api/approvals/:id/resolve", (req, res) => {
    const parsed = ResolveApprovalInputSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.flatten() });
      return;
    }
    const resolved = core.resolveApprovalAndResume(req.params.id, parsed.data);
    if (!resolved) {
      res.status(404).json({ error: "Không tìm thấy yêu cầu phê duyệt" });
      return;
    }
    res.json(resolved);
  });

  app.get("/api/routines", (_req, res) => {
    res.json(db.listRoutines());
  });

  app.post("/api/routines", (req, res) => {
    const parsed = CreateRoutineInputSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.flatten() });
      return;
    }
    const routine = core.createRoutineAndSync(parsed.data);
    res.status(201).json(routine);
  });

  app.patch("/api/routines/:id", (req, res) => {
    const enabled = Boolean(req.body?.enabled);
    const updated = core.toggleRoutineAndSync(req.params.id, enabled);
    if (!updated) {
      res.status(404).json({ error: "Không tìm thấy lịch tự động" });
      return;
    }
    res.json(updated);
  });

  app.post("/api/routines/:id/run", (req, res) => {
    const result = core.triggerRoutineNow(req.params.id);
    if (!result) {
      res.status(404).json({ error: "Không tìm thấy lịch tự động" });
      return;
    }
    res.status(201).json(result);
  });

  app.patch("/api/kpis/:businessLine", (req, res) => {
    const line = req.params.businessLine;
    if (line !== "fnb" && line !== "printing_3d") {
      res.status(400).json({ error: "Mảng kinh doanh không hợp lệ" });
      return;
    }
    const updated = db.updateKpi(line, req.body ?? {});
    core.broadcastUi({ type: "snapshot:updated" });
    res.json(updated);
  });

  const server = http.createServer(app);
  const wssAgents = new WebSocketServer({ noServer: true });
  const wssUi = new WebSocketServer({ noServer: true });

  wssAgents.on("connection", (ws) => core.attachAgentSocket(ws));
  wssUi.on("connection", (ws) => core.attachUiSocket(ws));

  server.on("upgrade", (request, socket, head) => {
    const url = new URL(request.url ?? "/", `http://${request.headers.host ?? "localhost"}`);
    if (url.pathname === "/ws/agents") {
      wssAgents.handleUpgrade(request, socket, head, (ws) => {
        wssAgents.emit("connection", ws, request);
      });
    } else if (url.pathname === "/ws/ui") {
      wssUi.handleUpgrade(request, socket, head, (ws) => {
        wssUi.emit("connection", ws, request);
      });
    } else {
      socket.destroy();
    }
  });

  return { app, server, core, db };
}
