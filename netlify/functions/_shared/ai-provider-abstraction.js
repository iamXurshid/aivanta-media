"use strict";
// Unified AI Provider Abstraction for AIVANTA Autonomous AI Marketing Agent.
// Supports text, image, and video providers with explicit credential checks,
// deterministic cost estimation, and safe non-billed dry-run fallback when
// external provider API keys are not configured (never fabricates live calls).

const PROVIDERS = Object.freeze({
  text: Object.freeze([
    { id: "openai", envKey: "OPENAI_API_KEY", model: "gpt-4o-mini", unitCostUsd: 0.0025, label: "OpenAI Text" },
    { id: "anthropic", envKey: "ANTHROPIC_API_KEY", model: "claude-3-5-haiku", unitCostUsd: 0.003, label: "Anthropic Text" },
    { id: "xai", envKey: "XAI_API_KEY", model: "grok-2-latest", unitCostUsd: 0.0035, label: "xAI Grok Text" }
  ]),
  image: Object.freeze([
    { id: "openai-image", envKey: "OPENAI_API_KEY", model: "gpt-image-1", unitCostUsd: 0.04, label: "OpenAI Image" },
    { id: "fal-flux", envKey: "FAL_API_KEY", model: "flux-schnell", unitCostUsd: 0.015, label: "Fal.ai Flux" }
  ]),
  video: Object.freeze([
    { id: "elevenlabs-video", envKey: "ELEVENLABS_API_KEY", model: "aivanta-video-v1", unitCostUsd: 0.18, label: "ElevenLabs / Video Pipeline" },
    { id: "runway", envKey: "RUNWAY_API_KEY", model: "gen3a_turbo", unitCostUsd: 0.25, label: "Runway Gen-3" }
  ])
});

function getProviderCapabilities(env = process.env) {
  const result = {};
  for (const [modality, list] of Object.entries(PROVIDERS)) {
    const entries = list.map((p) => {
      const configured = Boolean(env && String(env[p.envKey] || "").trim());
      return {
        id: p.id,
        label: p.label,
        model: p.model,
        env_key: p.envKey,
        unit_cost_usd: p.unitCostUsd,
        status: configured ? "configured" : "missing_credentials"
      };
    });
    const active = entries.find((e) => e.status === "configured") || null;
    result[modality] = {
      configured: Boolean(active),
      active_provider: active ? active.id : null,
      active_model: active ? active.model : null,
      execution_mode: active ? "live_ready" : "dry_run_missing_provider_credentials",
      providers: entries
    };
  }
  return result;
}

function estimateTaskCostUsd(taskType, platform, payload = {}, env = process.env) {
  const caps = getProviderCapabilities(env);
  if (taskType === "strategy_plan" || taskType === "generate_copy") {
    const p = PROVIDERS.text[0];
    return Number((p.unitCostUsd * Math.max(1, Number(payload.item_count || 1))).toFixed(6));
  }
  if (taskType === "generate_media") {
    const isVideo = payload.format === "reel" || payload.format === "video" || platform === "tiktok" || platform === "youtube_shorts";
    const list = isVideo ? PROVIDERS.video : PROVIDERS.image;
    const chosen = list.find((p) => Boolean(env && env[p.envKey])) || list[0];
    return Number((chosen.unitCostUsd * Math.max(1, Number(payload.item_count || 1))).toFixed(6));
  }
  return 0;
}

/**
 * Executes a single AI modality step.
 * Never performs paid external calls when forceDryRun is true (default in test/staging without approved paid execution)
 * or when provider credentials are missing.
 */
async function invokeProvider(modality, input = {}, options = {}) {
  const env = options.env || process.env;
  const caps = getProviderCapabilities(env);
  const modCap = caps[modality];
  if (!modCap) {
    throw new Error("Unsupported AI modality: " + modality);
  }
  const allowLive = Boolean(options.allowLivePaidCalls) && modCap.configured && typeof options.liveExecutor === "function";
  if (allowLive) {
    const live = await options.liveExecutor(modality, modCap.active_provider, input);
    return {
      ok: true,
      modality,
      provider: modCap.active_provider,
      model: modCap.active_model,
      execution_mode: "live",
      billed_cost_usd: Number(live.cost_usd || 0),
      output: live.output
    };
  }
  const reason = modCap.configured
    ? "dry_run_paid_calls_disabled"
    : "dry_run_missing_provider_credentials";

  return {
    ok: true,
    modality,
    provider: modCap.active_provider || PROVIDERS[modality][0].id,
    model: modCap.active_model || PROVIDERS[modality][0].model,
    execution_mode: reason,
    billed_cost_usd: 0,
    estimated_live_cost_usd: estimateTaskCostUsd(
      modality === "text" ? "generate_copy" : "generate_media",
      input.platform || "instagram",
      { format: input.format || (modality === "video" ? "reel" : "post"), item_count: 1 },
      env
    ),
    output: buildDeterministicDraft(modality, input)
  };
}

function buildDeterministicDraft(modality, input = {}) {
  const brand = input.brand || {};
  const brandName = brand.name || "AIVANTA Brand";
  const platform = input.platform || "instagram";
  const format = input.format || "post";
  const lang = String(input.language || brand.language || "uz").toLowerCase();
  const goal = input.goal || "brand_awareness";
  const title = input.title || (brandName + " — " + format.toUpperCase());

  if (modality === "text") {
    const ctaByLang = {
      uz: "Batafsil ma'lumot uchun profilimizga o'ting yoki izohda '+' qoldiring.",
      ru: "Переходите в профиль за подробностями или оставьте '+' в комментариях.",
      en: "Visit our profile for details or drop a '+' in the comments."
    };
    const hookByLang = {
      uz: brandName + " bilan yangi bosqich: " + (input.topic || goal.replace(/_/g, " ")),
      ru: "Новый уровень с " + brandName + ": " + (input.topic || goal.replace(/_/g, " ")),
      en: "Next level with " + brandName + ": " + (input.topic || goal.replace(/_/g, " "))
    };
    const key = lang.startsWith("ru") ? "ru" : lang.startsWith("en") ? "en" : "uz";
    const hashtags = [
      "#" + brandName.replace(/[^A-Za-z0-9]/g, "") || "#AIVANTA",
      "#" + platform.replace(/[^a-z0-9]/gi, ""),
      "#" + format,
      "#AIVANTA"
    ];
    return {
      title,
      caption: hookByLang[key] + "\n\n" + (brand.tagline ? brand.tagline + "\n" : "") + ctaByLang[key],
      hashtags,
      platform,
      format,
      language: key,
      character_count: (hookByLang[key] + ctaByLang[key]).length
    };
  }

  if (modality === "video") {
    const isVertical = format === "reel" || format === "story" || platform === "tiktok" || platform === "youtube_shorts";
    return {
      asset_type: "video",
      aspect_ratio: isVertical ? "9:16" : "16:9",
      width: isVertical ? 1080 : 1920,
      height: isVertical ? 1920 : 1080,
      duration_sec: format === "story" ? 15 : 30,
      mime_type: "video/mp4",
      file_size_mb: 12.4,
      storyboard_scenes: [
        { sec: "0-3", visual: "Hook visual with " + brandName + " logo", subtitle: title },
        { sec: "3-20", visual: "Core product/value demonstration", subtitle: brand.tagline || "Value showcase" },
        { sec: "20-30", visual: "Brand CTA end-card", subtitle: "Follow & DM" }
      ],
      render_status: "blueprint_ready_pending_provider_render"
    };
  }

  return {
    asset_type: "image",
    aspect_ratio: format === "story" ? "9:16" : "4:5",
    width: 1080,
    height: format === "story" ? 1920 : 1350,
    mime_type: "image/png",
    file_size_mb: 1.8,
    prompt: "Premium black and violet commercial visual for " + brandName + " (" + platform + " " + format + ")",
    render_status: "blueprint_ready_pending_provider_render"
  };
}

module.exports = {
  PROVIDERS,
  getProviderCapabilities,
  estimateTaskCostUsd,
  invokeProvider
};
