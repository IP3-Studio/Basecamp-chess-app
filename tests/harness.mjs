// Shared pieces of the online tests: an inspector client for logos-qt-mcp
// (newline-delimited JSON over TCP), an isolated dev-host instance, and steps.
// Each instance runs in its own process group with its own HOME and user dir;
// stop() kills the whole group and anything still matching its user dir.

import net from "node:net";
import fs from "node:fs";
import path from "node:path";
import { spawn, execSync } from "node:child_process";

export const RUN = process.env.CHESS_RUN;
export const WORK = process.env.CHESS_WORK || path.resolve("two-peer-work");
if (!RUN) { console.error("CHESS_RUN is required"); process.exit(2); }
fs.mkdirSync(WORK, { recursive: true });

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const stamp = () => new Date().toISOString().slice(11, 19);
export const log = (...a) => console.log(`[${stamp()}]`, ...a);

export class Inspector {
  constructor(port) { this.port = port; this.sock = null; this.id = 0; this.pending = new Map(); this.buf = ""; }
  async connect(timeoutMs = 90000) {
    const start = Date.now();
    for (;;) {
      try {
        await new Promise((res, rej) => {
          const s = net.createConnection({ host: "127.0.0.1", port: this.port });
          s.once("connect", () => { this.sock = s; res(); });
          s.once("error", rej);
          s.on("data", (c) => { this.buf += c.toString("utf-8"); this._drain(); });
          s.on("close", () => { this.sock = null; for (const [, p] of this.pending) p.reject(new Error("closed")); this.pending.clear(); });
        });
        return;
      } catch (e) {
        if (Date.now() - start > timeoutMs) throw new Error(`inspector :${this.port} not reachable: ${e.message}`);
        await sleep(500);
      }
    }
  }
  _drain() {
    let i;
    while ((i = this.buf.indexOf("\n")) !== -1) {
      const line = this.buf.slice(0, i).trim(); this.buf = this.buf.slice(i + 1);
      if (!line) continue;
      try { const m = JSON.parse(line); const p = this.pending.get(String(m.id)); if (p) { clearTimeout(p.t); this.pending.delete(String(m.id)); p.resolve(m); } } catch {}
    }
  }
  send(command, params = {}) {
    if (!this.sock) return Promise.reject(new Error("not connected"));
    const id = ++this.id;
    return new Promise((resolve, reject) => {
      const t = setTimeout(() => { this.pending.delete(String(id)); reject(new Error(`timeout ${command}`)); }, 20000);
      this.pending.set(String(id), { resolve, reject, t });
      this.sock.write(JSON.stringify({ id, command, params }) + "\n");
    });
  }
  close() { if (this.sock) this.sock.destroy(); }
}

export class Peer {
  constructor(name, port, extraEnv = {}) {
    this.name = name; this.port = port; this.extraEnv = extraEnv;
    this.home = path.join(WORK, `home-${name}`);
    this.userDir = path.join(this.home, "basecamp");
    this.logPath = path.join(WORK, `${name}.log`);
    this.proc = null; this.insp = null;
  }
  async start() {
    fs.mkdirSync(this.home, { recursive: true });
    const env = {
      ...process.env,
      HOME: this.home,
      LOGOS_USER_DIR: this.userDir,
      QML_INSPECTOR_PORT: String(this.port),
      QT_QPA_PLATFORM: process.env.CHESS_PLATFORM || "offscreen",
      LOGOS_QML_HOT_RELOAD: "0",
      ...this.extraEnv,
    };
    const out = fs.openSync(this.logPath, "a");
    this.proc = spawn(RUN, ["--user-dir", this.userDir], { env, stdio: ["ignore", out, out], cwd: WORK, detached: true });
    this.proc.on("exit", (code, sig) => { log(`${this.name}: process exited code=${code} sig=${sig}`); this.proc = null; });
    this.insp = new Inspector(this.port);
    await this.insp.connect();
    await this.waitFor(async () => (await this.eval("ready")) === true, 60000, "backend ready");
    log(`${this.name}: up`);
  }
  _children() {
    try {
      const pattern = this.userDir.replace(/^(.)/, "[$1]");
      const out = execSync(`pgrep -f ${JSON.stringify(pattern)} || true`, { encoding: "utf-8" });
      return out.split("\n").map((x) => parseInt(x, 10)).filter((n) => Number.isFinite(n) && n !== process.pid);
    } catch { return []; }
  }
  async stop() {
    if (this.insp) { this.insp.close(); this.insp = null; }
    const p = this.proc;
    if (p && p.pid) {
      try { process.kill(-p.pid, "SIGTERM"); } catch { try { p.kill("SIGTERM"); } catch {} }
      await Promise.race([new Promise((r) => p.once("exit", r)), sleep(8000)]);
    }
    for (let i = 0; i < 20; i++) {
      const kids = this._children();
      if (!kids.length) break;
      for (const pid of kids) { try { process.kill(pid, i < 5 ? "SIGTERM" : "SIGKILL"); } catch {} }
      await sleep(500);
    }
    log(`${this.name}: stopped`);
  }
  // Evaluate a JS expression in the QML root context (the root has `backend`).
  async eval(expression) {
    const r = await this.insp.send("evaluate", { expression });
    if (r.error) throw new Error(`${this.name}: evaluate ${expression}: ${r.error}`);
    return r.result;
  }
  async state() { return { online: await this.eval("backend.onlineState"), info: await this.eval("backend.onlineInfo") }; }
  async screenshot(label) {
    try {
      const r = await this.insp.send("screenshot", {});
      if (r.image) fs.writeFileSync(path.join(WORK, `${this.name}-${label}.png`), Buffer.from(r.image, "base64"));
    } catch (e) { log(`${this.name}: screenshot failed: ${e.message}`); }
  }
  async waitFor(fn, timeoutMs, desc) {
    const start = Date.now();
    let last = "";
    while (Date.now() - start < timeoutMs) {
      try { if (await fn()) return; } catch (e) { last = e.message; }
      await sleep(1000);
    }
    throw new Error(`${this.name}: timed out waiting for ${desc}${last ? ` (last: ${last})` : ""}`);
  }
}

export const results = [];
export async function step(name, fn) {
  log(`--- ${name}`);
  try { await fn(); results.push({ name, ok: true }); log(`PASS ${name}`); }
  catch (e) { results.push({ name, ok: false, error: e.message }); log(`FAIL ${name}: ${e.message}`); throw e; }
}

