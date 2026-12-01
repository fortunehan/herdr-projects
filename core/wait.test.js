// SHEP-122: the mods' 5 s wait loops (nextCommand(), watchFolder()) must not subscribe to the long-pending promise on
// every turn: QuickJS keeps each subscription until that promise settles, and the window's mods ran out of memory.
import { expect, test } from "bun:test";
import { readdirSync, readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { settleOr } from "../lib/wait.js";

const ROOT = join(import.meta.dir, "..");
const tick = () => new Promise((r) => setTimeout(r, 0));

// A promise that counts the subscriptions made to it.
function counted() {
  let resolve, reject;
  const p = new Promise((a, b) => { resolve = a; reject = b; });
  let subs = 0;
  const then = p.then.bind(p);
  p.then = (...a) => { subs++; return then(...a); };
  return { p, resolve, reject, subs: () => subs };
}

test("a thousand turns subscribe to the pending promise once (Promise.race: once per turn)", async () => {
  const raced = counted();
  for (let i = 0; i < 1000; i++) await Promise.race([raced.p, Promise.resolve("slept")]);
  expect(raced.subs()).toBe(1000);

  const long = counted();
  for (let i = 0; i < 1000; i++) expect(await settleOr(long.p, Promise.resolve("slept"))).toBe("slept");
  expect(long.subs()).toBe(1);
});

test("settles as the race would: the long promise's value, its error, or the sleep's", async () => {
  const long = counted();
  let sleepDone;
  const waiting = settleOr(long.p, new Promise((r) => { sleepDone = r; }));
  await tick();
  long.resolve("cmd");
  expect(await waiting).toBe("cmd");
  sleepDone(undefined);
  expect(await settleOr(long.p, new Promise(() => {}))).toBe("cmd");

  const failing = counted();
  const w = settleOr(failing.p, new Promise(() => {}));
  failing.reject(new Error("watch failed"));
  await expect(w).rejects.toThrow("watch failed");
  await expect(settleOr(failing.p, Promise.resolve(1))).rejects.toThrow("watch failed");

  expect(await settleOr(new Promise(() => {}), Promise.resolve("wait"))).toBe("wait");
});

test("only the latest turn's wait is kept: an earlier one settled by its sleep is let go", async () => {
  const long = counted();
  const waits = [];
  for (let i = 0; i < 3; i++) waits.push(settleOr(long.p, Promise.resolve(i)));
  expect(await Promise.all(waits)).toEqual([0, 1, 2]);
  const last = settleOr(long.p, new Promise(() => {}));
  long.resolve("late");
  expect(await last).toBe("late");
});

test("no window mod races a kept promise against cx.sleep in a loop (use settleOr from wait.js)", () => {
  const files = [];
  for (const m of readdirSync(join(ROOT, "mods"))) {
    const dir = join(ROOT, "mods", m);
    if (!existsSync(join(dir, "mod.json"))) continue;
    for (const f of readdirSync(dir)) if (f.endsWith(".js")) files.push(join("mods", m, f));
  }
  for (const f of readdirSync(join(ROOT, "lib"))) if (f.endsWith(".js")) files.push(join("lib", f));
  // A variable (kept across turns) raced against a sleep: Promise.race([cmd, cx.sleep(5000)]).
  // local.js's `ask` is a new fetch on each call, not kept.
  const KEPT = /Promise\.race\(\[\s*([\w$.]+)\s*,\s*cx\.sleep\(/g;
  const code = (f) => readFileSync(join(ROOT, f), "utf8").split("\n").filter((l) => !l.trim().startsWith("//")).join("\n");
  const bad = files.flatMap((f) => [...code(f).matchAll(KEPT)].filter((m) => m[1] !== "ask").map((m) => `${f}: ${m[0]}`));
  expect(bad).toEqual([]);
});
