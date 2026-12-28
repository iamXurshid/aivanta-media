"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { executeWithFailClosedCostGuard } = require("../netlify/functions/_shared/fail-closed-cost-guard");

// 0. Static wiring verification: all 3 Wave 2/3 endpoints MUST use fail-closed Cost Guard
for (const fn of ["ai-marketing-agent.js", "community-manager.js", "video-render-engine.js"]) {
  const src = fs.readFileSync(path.join(__dirname, "../netlify/functions", fn), "utf8");
  assert.ok(src.includes("executeWithFailClosedCostGuard"), `${fn} MUST wire executeWithFailClosedCostGuard`);
}

// Simulated atomic serialized store (mirrors Postgres FOR UPDATE row lock semantics)
function createAtomicMockDeps({ quotaLimit = 3, budgetUsd = 1.0, dbDown = false, ownerUserId = "user-owner" } = {}) {
  let usedUnits = 0;
  let committedUsd = 0;
  const reservations = new Map();
  const auditLogs = [];

  return {
    state: () => ({ usedUnits, committedUsd: Number(committedUsd.toFixed(6)), reservations, auditLogs }),
    deps: {
      restFn: async (q) => {
        if (dbDown) throw new Error("ECONNREFUSED Staging DB unreachable");
        if (q.includes(`user_id=eq.${ownerUserId}`)) return [{ workspace_id: "ws-1", role: "owner" }];
        return [];
      },
      auditFn: async (_u, action, _res, ref, details) => {
        auditLogs.push({ action, ref, ...details });
      },
      getRateFn: async () => {
        if (dbDown) throw new Error("DB timeout on rate catalog");
        return { id: "rate-v1" };
      },
      reserveUsageFn: async (_ws, _metric, units, refKey) => {
        if (dbDown) {
          const e = new Error("DB unavailable");
          e.status = 503;
          throw e;
        }
        if (usedUnits + units > quotaLimit) {
          const e = new Error("Monthly allowance reached");
          e.status = 429;
          e.code = "PLAN_LIMIT_REACHED";
          throw e;
        }
        usedUnits += units;
        reservations.set(refKey, { units, reservedUsd: 0, status: "usage_only" });
        return { ok: true, used: usedUnits, limit: quotaLimit };
      },
      releaseUsageFn: async (_ws, _metric, refKey) => {
        const r = reservations.get(refKey);
        if (r && r.units > 0) {
          usedUnits -= r.units;
          r.units = 0;
        }
        return { ok: true, released: true };
      },
      reserveAiCostFn: async (_ws, refKey, _prov, _mod, estUsd) => {
        if (dbDown) {
          const e = new Error("DB unavailable");
          e.status = 503;
          throw e;
        }
        if (committedUsd + estUsd > budgetUsd + 1e-9) {
          const e = new Error("Monthly AI provider cost budget reached");
          e.status = 429;
          e.code = "COST_BUDGET_EXCEEDED";
          throw e;
        }
        committedUsd += estUsd;
        const r = reservations.get(refKey) || { units: 0 };
        r.reservedUsd = estUsd;
        r.status = "reserved";
        reservations.set(refKey, r);
        return { ok: true, committed_usd: committedUsd };
      },
      settleAiCostFn: async (_ws, refKey, actualUsd) => {
        const r = reservations.get(refKey);
        if (r) {
          committedUsd = committedUsd - r.reservedUsd + actualUsd;
          r.actualUsd = actualUsd;
          r.status = "settled";
        }
        return { ok: true };
      },
      releaseAiCostFn: async (_ws, refKey) => {
        const r = reservations.get(refKey);
        if (r && r.status === "reserved") {
          committedUsd -= r.reservedUsd;
          r.actualUsd = 0;
          r.status = "released";
        }
        return { ok: true, released: true };
      }
    }
  };
}

async function runAll() {
  // TEST 1: Within limit -> allowed, reserved, settled, audited
  {
    const mock = createAtomicMockDeps({ quotaLimit: 2, budgetUsd: 1.0 });
    let providerCalls = 0;
    const res = await executeWithFailClosedCostGuard({
      workspaceId: "ws-1", userId: "user-owner", endpoint: "ai-marketing-agent:plan_run",
      estimatedUsd: 0.05, deps: mock.deps,
      operation: async () => { providerCalls++; return { text: "ok", actual_cost_usd: 0.03 }; }
    });
    assert.equal(res.ok, true);
    assert.equal(providerCalls, 1);
    assert.equal(res.actual_cost_usd, 0.03);
    assert.equal(mock.state().usedUnits, 1);
    assert.equal(mock.state().committedUsd, 0.03);
    assert.equal(mock.state().auditLogs[0].status, "settled");
  }

  // TEST 2: Over limit -> rejected (429), provider NOT called
  {
    const mock = createAtomicMockDeps({ quotaLimit: 0, budgetUsd: 1.0 });
    let providerCalls = 0;
    await assert.rejects(
      () => executeWithFailClosedCostGuard({
        workspaceId: "ws-1", userId: "user-owner", endpoint: "community-manager:ingest",
        estimatedUsd: 0.01, deps: mock.deps,
        operation: async () => { providerCalls++; return {}; }
      }),
      (err) => err.status === 429 && err.code === "PLAN_LIMIT_REACHED"
    );
    assert.equal(providerCalls, 0, "Provider MUST NOT be called when over limit");
  }

  // TEST 3: Cost Guard DB failure -> rejected fail-closed (503), provider NOT called
  {
    const mock = createAtomicMockDeps({ dbDown: true });
    let providerCalls = 0;
    await assert.rejects(
      () => executeWithFailClosedCostGuard({
        workspaceId: "ws-1", userId: "user-owner", endpoint: "video-render-engine:enqueue",
        estimatedUsd: 0.05, deps: mock.deps,
        operation: async () => { providerCalls++; return {}; }
      }),
      (err) => err.status === 503 && err.code === "COST_GUARD_DB_UNAVAILABLE"
    );
    assert.equal(providerCalls, 0, "Provider MUST NOT be called when DB is down");
  }

  // TEST 4: Workspace belongs to another user -> rejected (403), provider NOT called
  {
    const mock = createAtomicMockDeps({ ownerUserId: "user-owner" });
    let providerCalls = 0;
    await assert.rejects(
      () => executeWithFailClosedCostGuard({
        workspaceId: "ws-1", userId: "user-intruder", endpoint: "ai-marketing-agent:plan_run",
        estimatedUsd: 0.02, deps: mock.deps,
        operation: async () => { providerCalls++; return {}; }
      }),
      (err) => err.status === 403 && err.code === "WORKSPACE_ACCESS_DENIED"
    );
    assert.equal(providerCalls, 0, "Provider MUST NOT be called for non-member");
  }

  // TEST 5: Concurrent parallel requests racing against quota of 3 -> exact 3 allowed, 7 rejected, ZERO bypass!
  {
    const mock = createAtomicMockDeps({ quotaLimit: 3, budgetUsd: 10.0 });
    let providerCalls = 0;
    const settled = await Promise.allSettled(
      Array.from({ length: 10 }, (_, i) =>
        executeWithFailClosedCostGuard({
          workspaceId: "ws-1", userId: "user-owner", endpoint: "ai-marketing-agent:plan_run",
          estimatedUsd: 0.05, referenceKey: `parallel-req-${i}-12345678`, deps: mock.deps,
          operation: async () => {
            await new Promise((r) => setTimeout(r, 10));
            providerCalls++;
            return { ok: true, actual_cost_usd: 0.05 };
          }
        })
      )
    );
    const allowed = settled.filter((s) => s.status === "fulfilled").length;
    const rejected = settled.filter((s) => s.status === "rejected").length;
    assert.equal(allowed, 3, "Exactly 3 concurrent requests must succeed");
    assert.equal(rejected, 7, "Exactly 7 excess concurrent requests must be rejected");
    assert.equal(providerCalls, 3);
    assert.equal(mock.state().usedUnits, 3);
  }

  // TEST 6: Provider throws error -> BOTH usage & cost reservations released, actual_usd = 0, audit recorded!
  {
    const mock = createAtomicMockDeps({ quotaLimit: 2, budgetUsd: 1.0 });
    await assert.rejects(
      () => executeWithFailClosedCostGuard({
        workspaceId: "ws-1", userId: "user-owner", endpoint: "video-render-engine:enqueue",
        estimatedUsd: 0.15, deps: mock.deps,
        operation: async () => {
          const e = new Error("Upstream provider 502");
          e.code = "UPSTREAM_502";
          throw e;
        }
      }),
      /Upstream provider 502/
    );
    assert.equal(mock.state().usedUnits, 0, "Usage quota MUST be restored on provider failure");
    assert.equal(mock.state().committedUsd, 0, "AI cost budget MUST be restored on provider failure");
    assert.equal(mock.state().auditLogs[0].status, "failed_released");
    assert.equal(mock.state().auditLogs[0].actual_usd, 0);
  }

  // TEST 7: Explicit dry_run path -> requires workspace auth, never invokes provider, zero quota mutation
  {
    const mock = createAtomicMockDeps({ quotaLimit: 1, budgetUsd: 1.0 });
    let providerCalls = 0;
    const dry = await executeWithFailClosedCostGuard({
      workspaceId: "ws-1", userId: "user-owner", endpoint: "ai-marketing-agent:plan_run",
      estimatedUsd: 0.02, dryRun: true, deps: mock.deps,
      operation: async () => { providerCalls++; return {}; }
    });
    assert.equal(dry.dry_run, true);
    assert.equal(providerCalls, 0);
    assert.equal(mock.state().usedUnits, 0);
  }

  console.log("Wave 4.1 P0-2 Fail-Closed AI Cost Guard (all 6 mandatory scenarios + dry_run + 3-endpoint wiring) PASSED.");
}

runAll().catch((err) => { console.error(err); process.exit(1); });
