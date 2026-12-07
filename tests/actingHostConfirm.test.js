import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { createActingHostConfirmer } from "../js/core/actingHostConfirm.js";
import { resolveActingHostUserId } from "../js/core/hostPresence.js";
import { ACTING_HOST_CLIENT_STALE_MS, HOST_PRESENCE_STALE_MS } from "../js/config/lobbyLifecycle.js";

const flush = () => new Promise((r) => setTimeout(r, 0));

describe("hôte remplaçant confirmé par le serveur", () => {
  it("pas de boutons tant que le serveur n'a pas dit oui", async () => {
    let changes = 0;
    const c = createActingHostConfirmer({ rpc: async () => true, onChange: () => changes++ });
    assert.equal(c.check("L1", "u2"), false);
    await flush();
    assert.equal(c.check("L1", "u2"), true);
    assert.equal(changes, 1, "l'écran est redessiné quand la réponse arrive");
  });

  it("le serveur dit non (hôte encore là) : toujours pas de boutons", async () => {
    let changes = 0;
    const c = createActingHostConfirmer({ rpc: async () => false, onChange: () => changes++ });
    c.check("L1", "u2");
    await flush();
    assert.equal(c.check("L1", "u2"), false);
    assert.equal(changes, 0);
  });

  it("une seule question à la fois, redemandée après le délai", async () => {
    let t = 0;
    let calls = 0;
    const c = createActingHostConfirmer({ rpc: async () => (calls++, true), now: () => t, ttlMs: 10_000 });
    c.check("L1", "u2");
    c.check("L1", "u2");
    await flush();
    assert.equal(calls, 1);
    t = 5_000;
    c.check("L1", "u2");
    await flush();
    assert.equal(calls, 1, "réponse encore fraîche");
    t = 11_000;
    c.check("L1", "u2");
    await flush();
    assert.equal(calls, 2);
  });

  it("le serveur retire la main (hôte revenu) : boutons retirés", async () => {
    let t = 0;
    let answer = true;
    let changes = 0;
    const c = createActingHostConfirmer({ rpc: async () => answer, now: () => t, ttlMs: 10_000, onChange: () => changes++ });
    c.check("L1", "u2");
    await flush();
    answer = false;
    t = 20_000;
    c.check("L1", "u2");
    await flush();
    assert.equal(c.check("L1", "u2"), false);
    assert.equal(changes, 2);
  });

  it("panne réseau : on garde la réponse d'avant", async () => {
    let t = 0;
    let fail = false;
    const c = createActingHostConfirmer({
      rpc: async () => {
        if (fail) throw new TypeError("Failed to fetch");
        return true;
      },
      now: () => t,
      ttlMs: 10_000,
    });
    c.check("L1", "u2");
    await flush();
    fail = true;
    t = 20_000;
    c.check("L1", "u2");
    await flush();
    assert.equal(c.check("L1", "u2"), true);
  });

  it("autre salon ou autre joueur : on redemande", async () => {
    let calls = 0;
    const c = createActingHostConfirmer({ rpc: async () => (calls++, true) });
    c.check("L1", "u2");
    await flush();
    assert.equal(c.check("L2", "u2"), false);
    await flush();
    assert.equal(calls, 2);
  });
});

describe("marge du téléphone (150 s) avant de se déclarer remplaçant", () => {
  const now = Date.parse("2026-12-07T20:00:00Z");
  const participants = (hostAgeS) => [
    { userId: "h", isHost: true, lastSeenAt: new Date(now - hostAgeS * 1000).toISOString() },
    { userId: "a", lastSeenAt: new Date(now).toISOString() },
  ];

  it("130 s sans signal : le serveur accepterait, le téléphone attend encore", () => {
    assert.equal(ACTING_HOST_CLIENT_STALE_MS, HOST_PRESENCE_STALE_MS + 30_000);
    assert.equal(resolveActingHostUserId(participants(130), "h", now, HOST_PRESENCE_STALE_MS), "a");
    assert.equal(resolveActingHostUserId(participants(130), "h", now, ACTING_HOST_CLIENT_STALE_MS), "h");
  });

  it("160 s sans signal : le téléphone se déclare remplaçant", () => {
    assert.equal(resolveActingHostUserId(participants(160), "h", now, ACTING_HOST_CLIENT_STALE_MS), "a");
  });

  it("canActAsHost utilise la marge et la confirmation serveur", () => {
    const src = fs.readFileSync("js/core/gameSync.js", "utf8");
    const fn = src.slice(src.indexOf("export function canActAsHost()"), src.indexOf("/** Écrans de préparation"));
    assert.match(fn, /ACTING_HOST_CLIENT_STALE_MS/);
    assert.match(fn, /actingHostConfirmer\.check\(lobby\.id, uid\)/);
    assert.match(src, /supabase\.rpc\("is_acting_host", \{ p_lobby_id: lobbyId \}\)/);
  });
});
