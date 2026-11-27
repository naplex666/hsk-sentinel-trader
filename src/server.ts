/**
 * Dashboard server — zero dependencies, node:http only.
 * Serves public/index.html, GET /api/state (state.json), POST /api/control.
 */
import { createServer } from "node:http";
import { existsSync, readFileSync, writeFileSync } from "node:fs";

const PORT = Number(process.env.PORT ?? 8080);
const STATE_PATH = new URL("../../state.json", import.meta.url).pathname;
const CONTROLS_PATH = new URL("../../controls.json", import.meta.url).pathname;
const INDEX_PATH = new URL("../../public/index.html", import.meta.url).pathname;

const server = createServer((req, res) => {
  const url = new URL(req.url ?? "/", `http://localhost:${PORT}`);
  if (req.method === "GET" && url.pathname === "/") {
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    res.end(readFileSync(INDEX_PATH, "utf-8"));
    return;
  }
  if (req.method === "GET" && url.pathname === "/api/state") {
    if (!existsSync(STATE_PATH)) {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: "agent not started yet — run `npm start` first" }));
      return;
    }
    res.writeHead(200, { "content-type": "application/json" });
    res.end(readFileSync(STATE_PATH, "utf-8"));
    return;
  }
  if (req.method === "POST" && url.pathname === "/api/control") {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      try {
        const incoming = JSON.parse(body) as Record<string, unknown>;
        const allowed = ["riskPerTrade", "maxPositionSize", "pollSeconds", "paused", "strategy"];
        const next: Record<string, unknown> = existsSync(CONTROLS_PATH)
          ? JSON.parse(readFileSync(CONTROLS_PATH, "utf-8"))
          : {};
        for (const key of allowed) {
          if (key in incoming) next[key] = incoming[key];
        }
        writeFileSync(CONTROLS_PATH, JSON.stringify(next, null, 2));
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ ok: true, controls: next }));
      } catch (err) {
        res.writeHead(400, { "content-type": "application/json" });
        res.end(JSON.stringify({ ok: false, error: (err as Error).message }));
      }
    });
    return;
  }
  res.writeHead(404, { "content-type": "application/json" });
  res.end(JSON.stringify({ error: "not found" }));
});

server.listen(PORT, () => {
  console.log(`HSK Sentinel dashboard at http://localhost:${PORT}`);
});
