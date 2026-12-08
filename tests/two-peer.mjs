#!/usr/bin/env node
// Two-peer online test. Launches two isolated instances of the standalone dev
// host (A hosts, B joins), drives both through the QML inspector (logos-qt-mcp,
// newline-delimited JSON over TCP) and checks an online game end to end over
// the live delivery fleet (logos.dev): handshake, a move each way, game chat,
// and lobby chat both ways. No step may surface a send failure.
//
//   CHESS_RUN=./result-ui-dev/bin/run-logos-standalone-ui \
//   CHESS_WORK=/path/to/workdir  node tests/two-peer.mjs
//
// Each instance gets its own HOME and user dir, so the delivery module's
// persistence is separate. Screenshots and logs land in CHESS_WORK.

import fs from "node:fs";
import { log, sleep, Peer, step, results } from "./harness.mjs";

const A = new Peer("A", 3781);
const B = new Peer("B", 3782);
const code = `t${Date.now().toString(36)}`;
const q = (s) => JSON.stringify(s);

async function main() {
  await Promise.all([A.start(), B.start()]);

  await step("1 A hosts and its node comes up", async () => {
    await A.eval(`backend.hostOnlineGame(${q(code)}, true, 0, "Alice")`);
    await A.waitFor(async () => (await A.state()).online === "waiting", 240000, "host waiting");
    log(`A: ${JSON.stringify(await A.state())}`);
  });

  await step("2 B joins and both reach playing", async () => {
    await B.eval(`backend.joinOnlineGame(${q(code)}, "Bob")`);
    await Promise.all([
      A.waitFor(async () => (await A.state()).online === "playing", 300000, "A playing"),
      B.waitFor(async () => (await B.state()).online === "playing", 300000, "B playing"),
    ]);
    log(`A peer: ${await A.eval("backend.peerName")}, B peer: ${await B.eval("backend.peerName")}`);
  });

  await step("3 A (white) plays e2e4, B sees it", async () => {
    await A.eval(`backend.playerMove("e2e4")`);
    await B.waitFor(async () => (await B.eval("backend.lastMove")) === "e2e4", 120000, "e2e4 on B");
  });

  await step("4 B (black) plays e7e5, A sees it", async () => {
    await B.eval(`backend.playerMove("e7e5")`);
    await A.waitFor(async () => (await A.eval("backend.lastMove")) === "e7e5", 120000, "e7e5 on A");
  });

  await step("5 chat both ways", async () => {
    await A.eval(`backend.sendChat("hello from Alice")`);
    await sleep(500);
    await B.waitFor(async () => String(await B.eval("backend.chatLog")).includes("hello from Alice"), 120000, "A's chat on B");
    await B.eval(`backend.sendChat("hello from Bob")`);
    await A.waitFor(async () => String(await A.eval("backend.chatLog")).includes("hello from Bob"), 120000, "B's chat on A");
  });

  await step("6 lobby chat both ways", async () => {
    await Promise.all([A.eval(`backend.joinLobby("Alice")`), B.eval(`backend.joinLobby("Bob")`)]);
    await Promise.all([
      A.waitFor(async () => (await A.eval("backend.lobbyState")) === "on", 60000, "A in lobby"),
      B.waitFor(async () => (await B.eval("backend.lobbyState")) === "on", 60000, "B in lobby"),
    ]);
    await sleep(3000);
    await A.eval(`backend.sendLobbyChat("lobby hi from Alice")`);
    await B.waitFor(async () => String(await B.eval("backend.lobbyLog")).includes("lobby hi from Alice"), 120000, "A's lobby chat on B");
    await B.eval(`backend.sendLobbyChat("lobby hi from Bob")`);
    await A.waitFor(async () => String(await A.eval("backend.lobbyLog")).includes("lobby hi from Bob"), 120000, "B's lobby chat on A");
  });

  await step("7 no send failure, no network notice, no duplicate lines", async () => {
    for (const p of [A, B]) {
      const logs = String(await p.eval("backend.chatLog")) + "\n" + String(await p.eval("backend.lobbyLog"));
      if (logs.includes("could not be sent")) throw new Error(`${p.name}: ${logs}`);
      if (logs.includes("Another app started")) throw new Error(`${p.name}: unexpected network notice: ${logs}`);
      for (const text of ["hello from Alice", "hello from Bob", "lobby hi from Alice", "lobby hi from Bob"]) {
        const n = logs.split("\n").filter((l) => l.includes(text)).length;
        if (n > 1) throw new Error(`${p.name}: "${text}" shown ${n} times`);
      }
    }
  });
}

// Lines from each instance's log that show the node starting and messages
// going out and coming back.
function evidence(p) {
  let text = "";
  try { text = fs.readFileSync(p.logPath, "utf-8"); } catch { return; }
  const lines = text.split("\n");
  const pick = (re) => lines.filter((l) => re.test(l));
  const count = (re) => pick(re).length;
  log(`${p.name} evidence: createNode=${count(/DeliveryModuleImpl::createNode called/)} ` +
      `start=${count(/DeliveryModuleImpl::start called/)} isRunningProbe=${count(/getNodeInfo called with nodeInfoId: IsRunning/)} ` +
      `enrRead=${count(/getNodeInfo called with nodeInfoId: ENR/)} ` +
      `sendInitiated=${count(/Send initiated/)} sendFailed=${count(/Send failed/)} ` +
      `subscribeFailed=${count(/Subscribe failed/)} messageError=${count(/chess_ui: messageError/)}`);
  for (const l of [...pick(/preset|chess_ui: (nodeStarted|adopt|delivery node)/).slice(0, 6),
                   ...pick(/Send initiated/).slice(0, 3), ...pick(/Send failed|chess_ui: messageError/).slice(0, 5)])
    log(`${p.name}| ${l.trim().slice(0, 220)}`);
}

let failed = false;
try { await main(); }
catch (e) {
  failed = true;
  log(`stopped: ${e.message}`);
  for (const p of [A, B]) { if (p.insp) { try { log(`${p.name}: ${JSON.stringify(await p.state())}`); } catch {} } }
}
for (const p of [A, B]) { if (p.insp) await p.screenshot(failed ? "fail" : "end"); }
await A.stop(); await B.stop();
for (const p of [A, B]) evidence(p);
log("=== results");
for (const r of results) log(`${r.ok ? "PASS" : "FAIL"} ${r.name}${r.error ? `: ${r.error}` : ""}`);
log(failed ? "FAILED" : `ALL ${results.length} STEPS PASS`);
process.exit(failed ? 1 : 0);
