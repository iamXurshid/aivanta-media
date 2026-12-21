"use strict";

const assert = require("node:assert/strict");
const {
  LIVE_PAYMENTS_ENABLED,
  PLANS,
  getPlan,
  calculateCreditUsage,
  checkUsageAllowance,
  previewPlanChange
} = require("../netlify/functions/_shared/billing-plans");

// 1. Live payments strictly disabled
assert.equal(LIVE_PAYMENTS_ENABLED, false);

// 2. Plan catalog covers Free + 3 proposed paid tiers with strictly increasing limits
assert.deepEqual(Object.keys(PLANS), ["free", "starter", "growth", "agency"]);
assert.equal(getPlan("free").monthly_usd, 0);
assert.equal(getPlan("starter").monthly_usd, 19);
assert.equal(getPlan("growth").monthly_usd, 49);
assert.equal(getPlan("agency").monthly_usd, 149);
assert.equal(getPlan("enterprise-unknown"), null);

// 3. Credit usage calculation
const calc = calculateCreditUsage({ image_generation: 4, video_minute: 1, agent_run: 5, social_publish: 3 });
assert.equal(calc.total_credits, 4 * 5 + 1 * 25 + 5 * 2 + 3 * 1);

// 4. Negative usage rejected
assert.throws(() => calculateCreditUsage({ image_generation: -1 }), RangeError);

// 5. Free plan blocks video minutes (limit 0)
const freeVideo = checkUsageAllowance("free", {}, { monthly_video_minutes: 1 });
assert.equal(freeVideo.ok, false);
assert.equal(freeVideo.exceeded_limits[0].metric, "monthly_video_minutes");

// 6. Free plan allows usage within credits & limits
const freeOk = checkUsageAllowance("free", { monthly_images: 5, monthly_agent_runs: 5 }, { monthly_images: 2 });
assert.equal(freeOk.ok, true);
assert.equal(freeOk.credits_used, 7 * 5 + 5 * 2);
assert.equal(freeOk.credits_remaining, 50 - 45);

// 7. Starter plan rejects credit overage even when individual metric limits aren't exceeded
const starterCreditOver = checkUsageAllowance("starter", { monthly_images: 55, monthly_video_minutes: 2 }, { monthly_agent_runs: 10 });
assert.equal(starterCreditOver.ok, false);
assert.equal(starterCreditOver.credits_exceeded, true);

// 8. Upgrade preview proration calculation (demo only)
const up = previewPlanChange("starter", "growth", 15, 30);
assert.equal(up.demo_mode, true);
assert.equal(up.live_payments_enabled, false);
assert.equal(up.direction, "upgrade");
assert.equal(up.monthly_delta_usd, 30);
assert.equal(up.prorated_preview_usd, 15);
assert.equal(up.new_monthly_credits, 1200);

// 9. Downgrade preview calculation
const down = previewPlanChange("agency", "growth", 10, 30);
assert.equal(down.direction, "downgrade");
assert.equal(down.monthly_delta_usd, -100);
assert.equal(down.prorated_preview_usd, -33.33);

console.log("PASS: Billing plan, credits, usage limits & proration logic tests (9/9)");
