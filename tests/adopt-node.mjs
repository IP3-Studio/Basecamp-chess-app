#!/usr/bin/env node
// Node bootstrap paths that two-peer.mjs does not reach. Each scenario runs
// isolated dev-host instances and drives the lobby (and a game where noted),
// because joining the lobby needs a running node and shows every bootstrap
// message.
//
//   O  No other module: Chess creates and starts its own node on logos.dev.
//   X  Another module created and started the node on logos.test first.
//      Chess adopts it once it runs and says the network is not logos.dev.
//   S  Another module's start is slow (45 s). Chess waits for it, also while
//      the user retries, and never calls start itself (a second start would
//      fail and make delivery_module stop the node).
//   Y  Another module created the node and never started it. Chess waits,
//      reports that it is not running, and a retry still does not start it,
//      because Chess saw no failed start and no stop.
//   R  Another module stops the node while Chess hosts a game and sits in the
//      lobby. Chess says so, starts it again, subscribes to the game and the
//      lobby again, and a second player can then join that game.
//   Z  createNode fails for a reason other than "already initialized".
//      Chess shows that error instead of adopting.
//
// The "other module" is a set of env-gated test hooks in the backend:
// CHESS_UI_TEST_PRECREATE_NODE calls createNode (and start) on
// delivery_module before the normal bootstrap runs, which is what
// delivery_module sees when OneSecret or Presence got there first;
// CHESS_UI_TEST_STOP_NODE_AFTER_MS calls stop once; CHESS_UI_TEST_ADOPT_WAIT_MS
// shortens the 3-minute wait for another app's start.
//
//   CHESS_RUN=./result-ui-dev/bin/run-logos-standalone-ui \
//   CHESS_WORK=/path/to/workdir  node tests/adopt-node.mjs [O X S Y R Z]

import fs from "node:fs";
import { log, sleep, Peer, step, results } from "./harness.mjs";

const want = process.argv.slice(2);
const runs = (s) => want.length === 0 || want.includes(s);
const lobbyLog = async (p) => String(await p.eval("backend.lobbyLog"));
const lobbyState = async (p) => String(await p.eval("backend.lobbyState"));
// joinLobby reaches the backend asynchronously, so "offline" can still show
// right after the call. Settled means "on" or "error".
const settled = async (p) => ["on", "error"].includes(await lobbyState(p));

async function scenarioX() {
  const X = new Peer("X", 3783, { CHESS_UI_TEST_PRECREATE_NODE: "started:logos.test" });
  try {
    await X.start();
    await step("X1 node another module started on logos.test is adopted and named", async () => {
      await X.eval(`backend.joinLobby("Xavier")`);
      await X.waitFor(async () => settled(X), 240000, "lobby settles");
      const text = await lobbyLog(X);
      log(`X lobby state=${await lobbyState(X)} log:\n${text}`);
      if (!text.includes("Another app started the delivery node on logos.test"))
        throw new Error("no network notice naming logos.test");
      if (await lobbyState(X) !== "on") throw new Error("lobby did not come up on the adopted node");
    });
  } finally { await dump(X); await X.stop(); evidence(X); }
}

async function scenarioY() {
  const Y = new Peer("Y", 3784, { CHESS_UI_TEST_PRECREATE_NODE: "idle:logos.dev",
                                  CHESS_UI_TEST_ADOPT_WAIT_MS: "15000" });
  try {
    await Y.start();
    await step("Y1 created-but-never-started node: Chess waits, then reports it, never ready", async () => {
      await Y.eval(`backend.joinLobby("Yara")`);
      await Y.waitFor(async () => settled(Y), 90000, "first attempt settles");
      const text = await lobbyLog(Y);
      log(`Y lobby state=${await lobbyState(Y)} log:\n${text}`);
      if (await lobbyState(Y) !== "error") throw new Error("first attempt did not fail");
      if (!text.includes("Waiting for another app to finish starting")) throw new Error("no waiting line");
      if (!text.includes("no app finished starting it")) throw new Error("no 'not running' message");
    });
    await step("Y2 a retry still does not start a node it never saw fail or stop", async () => {
      await Y.eval(`backend.joinLobby("Yara")`);
      await Y.waitFor(async () => (await lobbyState(Y)) !== "error", 20000, "second attempt begins");
      await Y.waitFor(async () => settled(Y), 90000, "second attempt settles");
      if (await lobbyState(Y) !== "error") throw new Error("second attempt did not fail");
      const starts = count(Y, /DeliveryModuleImpl::start called/);
      if (starts !== 0) throw new Error(`Chess called start ${starts} times`);
    });
  } finally { await dump(Y); await Y.stop(); evidence(Y); }
}

async function scenarioS() {
  const S = new Peer("S", 3787, { CHESS_UI_TEST_PRECREATE_NODE: "slow:logos.dev:45000" });
  const code = `s3-${Math.random().toString(36).slice(2, 8)}`;
  try {
    await S.start();
    await step("S1 another app's slow start: Chess waits through retries and adopts", async () => {
      await S.eval(`backend.joinLobby("Sam")`);
      await sleep(10000);
      // A second action while the first waits joins the same wait.
      await S.eval(`backend.hostOnlineGame("${code}", true, 0, "Sam")`);
      await sleep(18000);
      // Round 2 gave up after about 20 s and the retry below then started
      // the node a second time.
      const at28 = await lobbyState(S);
      log(`S lobby state after 28 s: ${at28}`);
      if (at28 !== "starting") throw new Error(`lobby left "starting" before the slow start finished: ${at28}`);
      await S.eval(`backend.joinLobby("Sam")`);  // the user clicks again
      await S.waitFor(async () => settled(S), 240000, "lobby settles");
      await S.waitFor(async () => (await S.eval("backend.onlineState")) !== "starting", 60000, "game settles");
      const text = await lobbyLog(S);
      const st = await S.state();
      log(`S lobby state=${await lobbyState(S)} online=${JSON.stringify(st)} log:\n${text}`);
      if (await lobbyState(S) !== "on") throw new Error("lobby did not come up");
      if (st.online !== "waiting") throw new Error(`host did not reach waiting: ${st.online}`);
      const starts = count(S, /DeliveryModuleImpl::start called/);
      if (starts !== 1) throw new Error(`expected only the other app's start, saw ${starts}`);
      if (count(S, /chess_ui: delivery node exists and was stopped, starting it/))
        throw new Error("Chess started the node itself");
      if (count(S, /chess_ui: nodeStopped/)) throw new Error("the node was stopped");
      if (!count(S, /chess_ui: nodeStarted true/)) throw new Error("no nodeStarted true");
    });
  } finally { await dump(S); await S.stop(); evidence(S); }
}

async function scenarioR() {
  const R = new Peer("R", 3788, { CHESS_UI_TEST_STOP_NODE_AFTER_MS: "25000" });
  const J = new Peer("J", 3789);
  const code = `r3-${Math.random().toString(36).slice(2, 8)}`;
  const topic = `/logos-chess/1/game-${code}/json`;
  const chat = async (p) => String(await p.eval("backend.chatLog"));
  try {
    await R.start();
    await step("R1 host and lobby come up on Chess's own node", async () => {
      await R.eval(`backend.hostOnlineGame("${code}", true, 0, "Rosa")`);
      await R.waitFor(async () => (await R.eval("backend.onlineState")) === "waiting", 240000, "host waiting");
      await R.eval(`backend.joinLobby("Rosa")`);
      await R.waitFor(async () => settled(R), 60000, "lobby settles");
      if (await lobbyState(R) !== "on") throw new Error("lobby did not come up");
    });
    await step("R2 another app stops the node: Chess says so and starts it again", async () => {
      await R.waitFor(async () => (await chat(R)).includes("The delivery node stopped"), 90000, "stop line in game chat");
      log(`R info while down: ${await R.eval("backend.onlineInfo")}`);
      await R.waitFor(async () => (await chat(R)).includes("The delivery node is running again"), 240000, "running-again line");
      await R.waitFor(async () => String(await R.eval("backend.onlineInfo")).startsWith("Waiting for an opponent"), 60000, "waiting info restored");
      const lt = await lobbyLog(R);
      log(`R chat:\n${await chat(R)}\nR lobby:\n${lt}`);
      if (!lt.includes("The delivery node stopped") || !lt.includes("running again"))
        throw new Error("lobby did not show the stop and the restart");
      if (await lobbyState(R) !== "on") throw new Error("lobby is not on after the restart");
      const starts = count(R, /DeliveryModuleImpl::start called/);
      if (starts !== 2) throw new Error(`expected 2 starts (first and restart), saw ${starts}`);
      const gameSubs = count(R, new RegExp(`subscribe called with contentTopic: ${topic.replace(/[/.-]/g, "\\$&")}`));
      const lobbySubs = count(R, /subscribe called with contentTopic: \/logos-chess\/1\/lobby\/json/);
      log(`R evidence: gameSubscribe=${gameSubs} lobbySubscribe=${lobbySubs}`);
      if (gameSubs < 2) throw new Error("game topic not subscribed again");
      if (lobbySubs < 2) throw new Error("lobby topic not subscribed again");
    });
    await step("R3 after the restart a second player joins the same game", async () => {
      await J.start();
      await J.eval(`backend.joinOnlineGame("${code}", "Jo")`);
      await J.waitFor(async () => (await J.eval("backend.onlineState")) === "playing", 240000, "J playing");
      await R.waitFor(async () => (await R.eval("backend.onlineState")) === "playing", 120000, "R playing");
      log(`R=${JSON.stringify(await R.state())} J=${JSON.stringify(await J.state())}`);
    });
  } finally {
    await dump(R); await R.stop(); evidence(R);
    await J.stop(); evidence(J);
  }
}

async function scenarioO() {
  const O = new Peer("O", 3786);
  try {
    await O.start();
    await step("O1 own node on logos.dev, lobby joins without a notice", async () => {
      await O.eval(`backend.joinLobby("Olga")`);
      await O.waitFor(async () => settled(O), 240000, "lobby settles");
      const text = await lobbyLog(O);
      if (await lobbyState(O) !== "on") throw new Error("lobby did not come up");
      if (text.includes("Another app started")) throw new Error("unexpected network notice");
    });
  } finally { await dump(O); await O.stop(); evidence(O); }
}

async function scenarioZ() {
  const Z = new Peer("Z", 3785, { CHESS_UI_TEST_PRESET: "no.such.network" });
  try {
    await Z.start();
    await step("Z1 a real createNode error is shown, not adopted", async () => {
      await Z.eval(`backend.joinLobby("Zed")`);
      await Z.waitFor(async () => settled(Z), 60000, "attempt settles");
      const text = await lobbyLog(Z);
      log(`Z lobby state=${await lobbyState(Z)} log:\n${text}`);
      if (await lobbyState(Z) !== "error") throw new Error("lobby did not fail");
      if (!text.includes("Could not create the delivery node")) throw new Error("createNode error not shown");
    });
  } finally { await dump(Z); await Z.stop(); evidence(Z); }
}

// The lobby log as it was when the scenario ended, pass or fail.
async function dump(p) {
  try { log(`${p.name} final lobby state=${await lobbyState(p)} log:\n${await lobbyLog(p)}`); } catch {}
}

function count(p, re) {
  let text = "";
  try { text = fs.readFileSync(p.logPath, "utf-8"); } catch { return 0; }
  return text.split("\n").filter((l) => re.test(l)).length;
}

function evidence(p) {
  let text = "";
  try { text = fs.readFileSync(p.logPath, "utf-8"); } catch { return; }
  const lines = text.split("\n");
  const count = (re) => lines.filter((l) => re.test(l)).length;
  log(`${p.name} evidence: createNode=${count(/DeliveryModuleImpl::createNode called/)} ` +
      `createRejected=${count(/createNode rejected - context already initialized/)} ` +
      `start=${count(/DeliveryModuleImpl::start called/)} ` +
      `isRunningProbe=${count(/nodeInfoId: IsRunning/)} enrRead=${count(/nodeInfoId: ENR/)} ` +
      `subscribe=${count(/subscribe called/i)}`);
  for (const l of lines.filter((l) => /chess_ui:|Node started|preset|clusterId|createNode.*(fail|error|reject)/i.test(l)).slice(0, 30))
    log(`${p.name}| ${l.trim().slice(0, 220)}`);
}

let failed = false;
for (const [name, fn] of [["O", scenarioO], ["X", scenarioX], ["S", scenarioS], ["Y", scenarioY], ["R", scenarioR], ["Z", scenarioZ]]) {
  if (!runs(name)) continue;
  try { await fn(); } catch (e) { failed = true; log(`scenario ${name} stopped: ${e.message}`); }
  await sleep(1000);
}
log("=== results");
for (const r of results) log(`${r.ok ? "PASS" : "FAIL"} ${r.name}${r.error ? `: ${r.error}` : ""}`);
log(failed ? "FAILED" : `ALL ${results.length} STEPS PASS`);
process.exit(failed ? 1 : 0);
