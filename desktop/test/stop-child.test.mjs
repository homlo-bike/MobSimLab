// Runs against the compiled app (npm test builds it first).
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { EventEmitter } from "node:events";
import { test } from "node:test";
import { setImmediate } from "node:timers";
import { stopChild } from "../dist/stop-child.js";

/** A child process that only notes how it was killed, and ends when told to. */
function fakeChild() {
  const child = new EventEmitter();
  return Object.assign(child, {
    pid: 4321,
    exitCode: null,
    signalCode: null,
    kills: [],
    kill(s) {
      this.kills.push(s);
    },
  });
}

test("on Windows the child's whole tree is ended", async () => {
  const child = fakeChild();
  const ran = [];
  await stopChild(child, "win32", (cmd, args) => {
    ran.push([cmd, ...args]);
    setImmediate(() => child.emit("exit", 1));
    return new EventEmitter();
  });
  assert.deepEqual(ran, [["taskkill", "/pid", "4321", "/T", "/F"]]);
  assert.deepEqual(child.kills, []);
});

test("on Windows the child is killed when taskkill fails", async () => {
  const child = fakeChild();
  child.kill = (s) => {
    child.kills.push(s);
    child.emit("exit", 1);
  };
  await stopChild(child, "win32", () => {
    const killer = new EventEmitter();
    setImmediate(() => killer.emit("exit", 1));
    return killer;
  });
  assert.deepEqual(child.kills, ["SIGKILL"]);
});

test("elsewhere the child is asked to stop, and a stopped child is left alone", async () => {
  const child = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"]);
  await stopChild(child, "linux");
  assert.equal(child.signalCode, "SIGTERM");
  await stopChild(child, "linux");
  await stopChild(undefined);
});
