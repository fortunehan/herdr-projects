// A wait on a promise that can stay pending for hours (nextCommand(), watchFolder() of a quiet folder) that still
// wakes up every few seconds, so a reload's old build ends at its next cx use (SHEP-122).
// Promise.race([long, cx.sleep(5000)]) in a loop adds one reaction to `long` on every turn, and QuickJS keeps them
// all until `long` settles: about 400 bytes a turn, megabytes a day per loop, until every mod's view fails with
// "out of memory". settleOr() subscribes to `long` once and hands each turn's wait the latest wake-up instead.
//
// Shared: the source is lib/wait.js; bin/sync-shared copies it into each mod in lib/COPIES.
// Edit lib/wait.js, never a mod's copy, then run bin/sync-shared.
const WAIT = Symbol("wait");

// Settles as `long` or `short` (a cx.sleep), whichever settles first, as Promise.race([long, short]) does.
export function settleOr(long, short) {
  let w = long[WAIT];
  if (!w) {
    w = long[WAIT] = { done: false, ok: true, value: undefined, wake: null };
    const end = (ok) => (value) => { w.done = true; w.ok = ok; w.value = value; const wake = w.wake; w.wake = null; wake?.(); };
    long.then(end(true), end(false));
  }
  if (w.done) return w.ok ? Promise.resolve(w.value) : Promise.reject(w.value);
  return new Promise((resolve, reject) => {
    w.wake = () => (w.ok ? resolve(w.value) : reject(w.value));
    short.then(resolve, reject);
  });
}
