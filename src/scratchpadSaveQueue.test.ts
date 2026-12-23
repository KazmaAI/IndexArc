// @vitest-environment jsdom
// The save queue sanitizes note HTML through DOMPurify before posting, so
// these tests need a DOM.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  enqueueScratchpadSave,
  drainScratchpadSaves,
  forceSaveScratchpadTab,
  setSyncedScratchpadTabs,
  setScratchpadConflictHandler,
  setScratchpadFailureHandler,
  __resetScratchpadSaveQueueForTests,
  purgeScratchpadMirrorOnLock,
  forgetScratchpadTab,
  getScratchpadConflicts,
  getUnsyncedScratchpadTabs,
  resolveScratchpadConflict,
} from "./scratchpadSaveQueue";
import type { ScratchTab } from "./types";

const tab = (id: string, content: string): ScratchTab => ({ id, title: `T-${id}`, content });
let conflictsRouted = 0;

// Minimal fetch mock: records posts to the granular content endpoint.
const posts: { url: string; body: any; keepalive: boolean }[] = [];
let failNext = false;

beforeEach(() => {
  __resetScratchpadSaveQueueForTests();
  conflictsRouted = 0;
  setScratchpadConflictHandler(() => { conflictsRouted += 1; });
  posts.length = 0;
  failNext = false;
  (globalThis as any).fetch = vi.fn(async (url: string, init?: RequestInit) => {
    const body = JSON.parse((init?.body as string) || "{}");
    if (failNext) throw new Error("offline");
    if (String(url).includes("/content")) posts.push({ url: String(url), body, keepalive: init?.keepalive === true });
    return { ok: true, status: 200, json: async () => ({}) } as any;
  });
});

afterEach(() => {
  vi.useRealTimers();
});

describe("scratchpadSaveQueue", () => {
  it("flushes changed tabs after the debounce with the latest content", async () => {
    vi.useFakeTimers();
    enqueueScratchpadSave([tab("a", "one")]);
    enqueueScratchpadSave([tab("a", "two")]); // last-writer-wins
    expect(posts.length).toBe(0);
    await vi.advanceTimersByTimeAsync(1000);
    expect(posts.length).toBe(1);
    expect(posts[0].url).toContain("/api/scratchpad/tabs/a/content");
    expect(posts[0].body.content).toBe("two");
  });

  it("only saves tabs whose content differs from the synced mirror", async () => {
    setSyncedScratchpadTabs([tab("a", "same"), { ...tab("b", "same"), rev: 4 }]);
    enqueueScratchpadSave([tab("a", "same"), tab("b", "same"), tab("c", "new")]);
    await drainScratchpadSaves();
    // "a" unchanged, "b" unchanged, "c" is new → exactly one post
    expect(posts.length).toBe(1);
    expect(posts[0].url).toContain("/tabs/c/content");
  });

  it("sends the base rev from the synced mirror", async () => {
    setSyncedScratchpadTabs([{ ...tab("b", "old"), rev: 7 }]);
    enqueueScratchpadSave([tab("b", "new")]);
    await drainScratchpadSaves();
    expect(posts[0].body.base_rev).toBe(7);
  });

  it("drain() posts immediately without waiting for the debounce", async () => {
    enqueueScratchpadSave([tab("b", "urgent")]);
    await drainScratchpadSaves();
    expect(posts.length).toBe(1);
    expect(posts[0].body.content).toBe("urgent");
  });

  it("re-queues and retries after a failed post", async () => {
    vi.useFakeTimers();
    failNext = true;
    enqueueScratchpadSave([tab("c", "keep-me")]);
    await vi.advanceTimersByTimeAsync(1000); // first attempt fails
    expect(posts.length).toBe(0);
    failNext = false;
    await vi.advanceTimersByTimeAsync(6000); // retry fires
    expect(posts.length).toBe(1);
    expect(posts[0].body.content).toBe("keep-me");
  });

  it("routes 409 conflicts to the handler instead of retrying", async () => {
    const conflicts: any[] = [];
    setScratchpadConflictHandler((serverTab) => conflicts.push(serverTab));
    (globalThis as any).fetch = vi.fn(async () =>
      ({ ok: false, status: 409, json: async () => ({ server_tab: { id: "d", content: "server" } }) }) as any
    );
    enqueueScratchpadSave([tab("d", "mine")]);
    await drainScratchpadSaves();
    expect(conflicts).toEqual([{ id: "d", content: "server" }]);
    expect(posts.length).toBe(0);
  });

  it("adopts the server's rev after a save — no self-conflict on the next save", async () => {
    // Regression: the queue used to keep its stale rev after a successful
    // save while the server bumped its own — every subsequent edit then
    // 409'd ("changed in another window") against the app's own write.
    let serverRev = 1;
    (globalThis as any).fetch = vi.fn(async (_url: string, init?: RequestInit) => {
      const body = JSON.parse((init?.body as string) || "{}");
      serverRev += 1;
      const res = { ok: true, status: 200, json: async () => ({ tab: { id: body.id ?? "z", rev: serverRev } }) };
      // Record what base_rev each save carried.
      posts.push({ url: String(_url), body, keepalive: false });
      return res as any;
    });
    setSyncedScratchpadTabs([{ ...tab("z", "v1"), rev: 1 }]);
    enqueueScratchpadSave([tab("z", "v2")]);
    await drainScratchpadSaves();
    expect(posts[0].body.base_rev).toBe(1);
    enqueueScratchpadSave([tab("z", "v3")]);
    await drainScratchpadSaves();
    expect(posts[1].body.base_rev).toBe(2); // adopted from the server's response
    // And no 409 was ever raised.
    expect(conflictsRouted).toBe(0);
  });

  it("reports save failures through the failure handler and clears on recovery", async () => {
    vi.useFakeTimers();
    const states: boolean[] = [];
    setScratchpadFailureHandler((failing) => states.push(failing));
    // Server down: first flush throws, the queue flags the failure.
    (globalThis as any).fetch = vi.fn(async () => { throw new Error("offline"); });
    enqueueScratchpadSave([tab("f", "typed-while-down")]);
    await drainScratchpadSaves();
    expect(states).toEqual([true]);
    // Retry succeeds -> failure flag clears.
    (globalThis as any).fetch = vi.fn(async (url: string, init?: RequestInit) => {
      const body = JSON.parse((init?.body as string) || "{}");
      if (String(url).includes("/content")) posts.push({ url: String(url), body, keepalive: init?.keepalive === true });
      return { ok: true, status: 200, json: async () => ({}) } as any;
    });
    await vi.advanceTimersByTimeAsync(6000); // retry timer fires the pending save
    expect(posts.length).toBe(1);
    expect(states).toEqual([true, false]);
  });

  it("forceSaveScratchpadTab posts with force and no base rev", async () => {
    await forceSaveScratchpadTab(tab("e", "mine-wins"));
    expect(posts.length).toBe(1);
    expect(posts[0].body.force).toBe(true);
    expect(posts[0].body.base_rev).toBeUndefined();
    expect(posts[0].body.content).toBe("mine-wins");
  });

  it("steady-state saves never set keepalive (Chromium's 64 KiB keepalive body cap must not gate large notes)", async () => {
    const big = `<p>${"x".repeat(200_000)}</p>`; // ~200 KB — over the keepalive cap
    enqueueScratchpadSave([tab("big", big)]);
    await drainScratchpadSaves();
    expect(posts.length).toBe(1);
    expect(posts[0].keepalive).toBe(false);
    expect(posts[0].body.content.length).toBeGreaterThan(64 * 1024);
  });

  it("exit-flush (keepalive) retries without keepalive when Chromium rejects the oversized body", async () => {
    const big = `<p>${"y".repeat(200_000)}</p>`;
    (globalThis as any).fetch = vi.fn(async (url: string, init?: RequestInit) => {
      // Emulate Chromium: keepalive bodies > 64 KiB throw TypeError pre-network.
      if (init?.keepalive === true && ((init.body as string) || "").length > 64 * 1024) {
        throw new TypeError("Failed to fetch");
      }
      const body = JSON.parse((init?.body as string) || "{}");
      posts.push({ url: String(url), body, keepalive: init?.keepalive === true });
      return { ok: true, status: 200, json: async () => ({}) } as any;
    });
    enqueueScratchpadSave([tab("big-exit", big)]);
    await drainScratchpadSaves({ keepalive: true });
    expect(posts.length).toBe(1);
    expect(posts[0].keepalive).toBe(false);
    expect(posts[0].body.content.length).toBeGreaterThan(64 * 1024);
  });

  it("a 409 on one tab no longer starves the other changed tabs in the same flush", async () => {
    // Regression: the flush used to abort on the first refused tab, dropping
    // every later tab's save from the batch (silent data loss).
    (globalThis as any).fetch = vi.fn(async (url: string, init?: RequestInit) => {
      const body = JSON.parse((init?.body as string) || "{}");
      if (String(url).includes("/tabs/a/content")) {
        return { ok: false, status: 409, json: async () => ({ server_tab: { id: "a", content: "server" } }) } as any;
      }
      posts.push({ url: String(url), body, keepalive: init?.keepalive === true });
      return { ok: true, status: 200, json: async () => ({}) } as any;
    });
    enqueueScratchpadSave([tab("a", "conflicted"), tab("b", "innocent")]);
    await drainScratchpadSaves();
    expect(conflictsRouted).toBe(1); // the 409 was surfaced
    expect(posts.length).toBe(1); // ...but tab b still saved
    expect(posts[0].url).toContain("/tabs/b/content");
  });

  it("a save refused because the VAULT is locked is held and lands after unlock", async () => {
    // Regression: every 423 was read as "protected note" — the save was
    // dropped AND marked synced, losing the last words typed before a lock.
    let locked = true;
    (globalThis as any).fetch = vi.fn(async (url: string, init?: RequestInit) => {
      const body = JSON.parse((init?.body as string) || "{}");
      if (locked) return { ok: false, status: 423, json: async () => ({ error: "Vault is locked", is_locked: true }) } as any;
      posts.push({ url: String(url), body, keepalive: init?.keepalive === true });
      return { ok: true, status: 200, json: async () => ({ tab: { ...body, id: "a", rev: 2 } }) } as any;
    });
    setSyncedScratchpadTabs([{ ...tab("a", "hello"), rev: 1 }]);
    enqueueScratchpadSave([tab("a", "hello last words")]);
    await drainScratchpadSaves();
    expect(posts.length).toBe(0);
    purgeScratchpadMirrorOnLock(); // the app's lock path must keep the held save
    locked = false;
    await drainScratchpadSaves(); // remount after unlock drains first
    expect(posts.length).toBe(1);
    expect(posts[0].body.content).toBe("hello last words");
    expect(posts[0].body.base_rev).toBe(1);
  });

  it("locking does not make every note look changed, and keeps the rev for the next save", async () => {
    let locked = false;
    (globalThis as any).fetch = vi.fn(async (url: string, init?: RequestInit) => {
      const body = JSON.parse((init?.body as string) || "{}");
      posts.push({ url: String(url), body, keepalive: false });
      if (locked) return { ok: false, status: 423, json: async () => ({ is_locked: true }) } as any;
      return { ok: true, status: 200, json: async () => ({}) } as any;
    });
    setSyncedScratchpadTabs([{ ...tab("a", "note a"), rev: 4 }, { ...tab("b", "note b"), rev: 9 }]);
    purgeScratchpadMirrorOnLock();
    locked = true;
    // The scratchpad unmounts behind the lock screen and flushes what it shows.
    enqueueScratchpadSave([tab("a", "note a"), tab("b", "note b")]);
    await drainScratchpadSaves();
    expect(posts.length).toBe(0);
    expect(getUnsyncedScratchpadTabs()).toEqual([]);
    // The flush must not have put the purged text back: a second unchanged
    // snapshot is still recognised without it.
    enqueueScratchpadSave([tab("a", "note a"), tab("b", "note b")]);
    await drainScratchpadSaves();
    expect(posts.length).toBe(0);

    // After unlock a real edit still carries the rev it was based on.
    locked = false;
    enqueueScratchpadSave([tab("a", "note a, edited"), tab("b", "note b")]);
    await drainScratchpadSaves();
    expect(posts.map((p) => [p.body.content, p.body.base_rev])).toEqual([["note a, edited", 4]]);
  });

  it("forgetting a tab drops its held conflict", async () => {
    (globalThis as any).fetch = vi.fn(async () => ({ ok: false, status: 409, json: async () => ({ server_tab: { ...tab("c", "theirs"), rev: 2 } }) }) as any);
    setSyncedScratchpadTabs([{ ...tab("c", "base"), rev: 1 }]);
    enqueueScratchpadSave([tab("c", "mine")]);
    await drainScratchpadSaves();
    expect(getScratchpadConflicts().map((c) => c.id)).toEqual(["c"]);
    // Re-flushing the same text must not quietly mark the conflict as saved.
    enqueueScratchpadSave([tab("c", "mine")]);
    await drainScratchpadSaves();
    enqueueScratchpadSave([tab("c", "mine")]);
    await drainScratchpadSaves();
    expect(getScratchpadConflicts().map((c) => c.id)).toEqual(["c"]);
    forgetScratchpadTab("c");
    expect(getScratchpadConflicts()).toEqual([]);
    expect(getUnsyncedScratchpadTabs()).toEqual([]);
  });

  it("a newer snapshot of a held tab wins, and a deleted tab is not resurrected", async () => {
    let locked = true;
    (globalThis as any).fetch = vi.fn(async (url: string, init?: RequestInit) => {
      const body = JSON.parse((init?.body as string) || "{}");
      if (locked) return { ok: false, status: 423, json: async () => ({ is_locked: true }) } as any;
      posts.push({ url: String(url), body, keepalive: false });
      return { ok: true, status: 200, json: async () => ({}) } as any;
    });
    enqueueScratchpadSave([tab("a", "v1"), tab("gone", "x")]);
    await drainScratchpadSaves();
    enqueueScratchpadSave([tab("a", "v2")]);
    forgetScratchpadTab("gone");
    locked = false;
    await drainScratchpadSaves();
    expect(posts.map((p) => [p.url.includes("/tabs/a/") ? "a" : "other", p.body.content])).toEqual([["a", "v2"]]);
  });

  it("a protected note's 423 is still dropped (not retried)", async () => {
    (globalThis as any).fetch = vi.fn(async () => ({ ok: false, status: 423, json: async () => ({ error: "This note is protected" }) }) as any);
    enqueueScratchpadSave([tab("p", "edit")]);
    await drainScratchpadSaves();
    const calls = (globalThis as any).fetch.mock.calls.length;
    await drainScratchpadSaves();
    expect((globalThis as any).fetch.mock.calls.length).toBe(calls);
  });

  // A fake server with real optimistic concurrency: rev bumps on every
  // content change, and a stale base_rev with different content is a 409.
  function revServer(start: Record<string, { content: string; rev: number }>) {
    const db = { ...start };
    (globalThis as any).fetch = vi.fn(async (url: string, init?: RequestInit) => {
      const id = decodeURIComponent(String(url).split("/tabs/")[1].split("/")[0]);
      const body = JSON.parse((init?.body as string) || "{}");
      const cur = db[id];
      if (cur && Number.isFinite(body.base_rev) && cur.rev > body.base_rev && cur.content !== body.content) {
        return { ok: false, status: 409, json: async () => ({ server_tab: { id, ...cur } }) } as any;
      }
      const changed = !cur || cur.content !== body.content;
      db[id] = { content: body.content, rev: changed ? (cur?.rev ?? 0) + 1 : cur.rev };
      return { ok: true, status: 200, json: async () => ({ tab: { id, title: body.title, ...db[id] } }) } as any;
    });
    return db;
  }

  it("typing after a title-only change never raises a false 'changed in another window' conflict", async () => {
    // Loaded from the server at rev 5; the editor's tab list keeps rev 5
    // forever (the queue's saves never write revs back into React state).
    revServer({ a: { content: "<p>x</p>", rev: 5 } });
    const loaded = { id: "a", title: "Scratch 2", content: "<p>x</p>", rev: 5 };
    setSyncedScratchpadTabs([loaded]);
    // Typing saves: the server is now at rev 6.
    enqueueScratchpadSave([{ ...loaded, content: "<p>xy</p>" }]);
    await drainScratchpadSaves();
    // Auto-title (or a pin) changes the tab list without changing content.
    enqueueScratchpadSave([{ ...loaded, title: "xy", content: "<p>xy</p>" }]);
    await drainScratchpadSaves();
    // More typing must save, not 409 against the app's own earlier save.
    enqueueScratchpadSave([{ ...loaded, title: "xy", content: "<p>xyz</p>" }]);
    await drainScratchpadSaves();
    expect(conflictsRouted).toBe(0);
  });

  it("re-baselining from the editor's (stale-rev) tab list cannot roll a rev back", async () => {
    revServer({ a: { content: "<p>x</p>", rev: 5 } });
    const loaded = { id: "a", title: "A", content: "<p>x</p>", rev: 5 };
    setSyncedScratchpadTabs([loaded]);
    enqueueScratchpadSave([{ ...loaded, content: "<p>xy</p>" }]);
    await drainScratchpadSaves();
    // e.g. after a tab reorder/pin, the mirror was reset from React state.
    setSyncedScratchpadTabs([{ ...loaded, content: "<p>xy</p>" }]);
    enqueueScratchpadSave([{ ...loaded, content: "<p>xyz</p>" }]);
    await drainScratchpadSaves();
    expect(conflictsRouted).toBe(0);
  });

  it("retries a save when only the rev moved and the server text is unchanged", async () => {
    revServer({ a: { content: "<p>x</p>", rev: 2 } });
    setSyncedScratchpadTabs([{ ...tab("a", "<p>x</p>"), rev: 1 }]);
    enqueueScratchpadSave([tab("a", "<p>xy</p>")]);
    await drainScratchpadSaves();
    expect(conflictsRouted).toBe(0);
    expect(getScratchpadConflicts()).toEqual([]);
    const bodies = (globalThis as any).fetch.mock.calls.map((c: any[]) => JSON.parse(c[1].body));
    expect(bodies.some((b: any) => b.base_rev === 2 && b.content === "<p>xy</p>")).toBe(true);
  });

  it("a 409 keeps the unsaved text and does not mark it saved", async () => {
    revServer({ a: { content: "<p>server</p>", rev: 4 } });
    setSyncedScratchpadTabs([{ ...tab("a", "<p>old</p>"), rev: 1 }]);
    enqueueScratchpadSave([tab("a", "<p>mine</p>")]);
    await drainScratchpadSaves();
    expect(conflictsRouted).toBe(1);
    expect(getScratchpadConflicts()[0]?.mine.content).toBe("<p>mine</p>");
    expect(getUnsyncedScratchpadTabs().map((t) => t.content)).toEqual(["<p>mine</p>"]);
    const calls = (globalThis as any).fetch.mock.calls.length;
    enqueueScratchpadSave([tab("a", "<p>mine</p>")]);
    await drainScratchpadSaves();
    expect((globalThis as any).fetch.mock.calls.length).toBe(calls);
  });

  it("keep-mine force-saves the held text", async () => {
    revServer({ a: { content: "<p>server</p>", rev: 4 } });
    setSyncedScratchpadTabs([{ ...tab("a", "<p>old</p>"), rev: 1 }]);
    enqueueScratchpadSave([tab("a", "<p>mine</p>")]);
    await drainScratchpadSaves();
    resolveScratchpadConflict("a", true);
    await drainScratchpadSaves();
    expect(getScratchpadConflicts()).toEqual([]);
    const bodies = (globalThis as any).fetch.mock.calls.map((c: any[]) => JSON.parse(c[1].body));
    expect(bodies.some((b: any) => b.force === true && b.content === "<p>mine</p>")).toBe(true);
  });

  it("a failed flush does not clobber a newer snapshot enqueued while it was in flight", async () => {
    vi.useFakeTimers();
    let rejectFirst: (e: Error) => void = () => {};
    let first = true;
    (globalThis as any).fetch = vi.fn((url: string, init?: RequestInit) => {
      if (first) {
        first = false;
        return new Promise((_resolve, reject) => { rejectFirst = reject; });
      }
      const body = JSON.parse((init?.body as string) || "{}");
      posts.push({ url: String(url), body, keepalive: init?.keepalive === true });
      return Promise.resolve({ ok: true, status: 200, json: async () => ({}) } as any);
    });
    enqueueScratchpadSave([tab("a", "v1")]);
    await vi.advanceTimersByTimeAsync(1000); // debounce fires; first post now in flight
    enqueueScratchpadSave([tab("a", "v2")]); // user keeps typing during the failing flush
    rejectFirst(new Error("offline"));
    await vi.advanceTimersByTimeAsync(0); // let the catch run
    await vi.advanceTimersByTimeAsync(6000); // retry/debounce flush
    expect(posts.length).toBeGreaterThanOrEqual(1);
    expect(posts[posts.length - 1].body.content).toBe("v2");
  });
});
