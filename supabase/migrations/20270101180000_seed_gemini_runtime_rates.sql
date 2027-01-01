-- Seed current Gemini Developer API Standard-tier model rates.
-- Prices verified against Google's official pricing page on 2027-01-01.
-- The image model rate is seeded separately because its output is billed at image-token rates.

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.ai_provider_model_rates
    WHERE provider = 'gemini' AND model = 'gemini-3.1-flash-lite'
      AND enabled = true AND effective_until IS NULL
  ) THEN
    PERFORM public.aivanta_save_ai_provider_rate(
      'gemini', 'gemini-3.1-flash-lite', 0.25, 1.50, 4096, true, now()
    );
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.ai_provider_model_rates
    WHERE provider = 'gemini' AND model = 'gemini-3.8-flash'
      AND enabled = true AND effective_until IS NULL
  ) THEN
    PERFORM public.aivanta_save_ai_provider_rate(
      'gemini', 'gemini-3.8-flash', 1.50, 7.50, 8192, true, now()
    );
  END IF;
END;
$$;
