// Production-only guard for automation jobs that publish publicly (Telegram, X, social platforms)
// or post operations reports to Telegram. These jobs must only ever read the production
// Supabase project, so a test/preview project URL must stop the job before any Supabase access.
// Accepted: exactly https://jmeiqyktdzbrcbbrbdtl.supabase.co, with an optional single root
// trailing slash (the scripts already strip trailing slashes). Whitespace, credentials, ports,
// paths, query strings and fragments are rejected.
export const PRODUCTION_SUPABASE_ORIGIN = "https://jmeiqyktdzbrcbbrbdtl.supabase.co";

export function isProductionSupabaseUrl(value) {
  if (typeof value !== "string" || !value) return false;
  const raw = value.endsWith("/") && !value.endsWith("//") ? value.slice(0, -1) : value;
  return raw === PRODUCTION_SUPABASE_ORIGIN;
}

export function assertProductionSupabaseUrl(jobName, value = process.env.SUPABASE_URL) {
  if (!isProductionSupabaseUrl(value)) {
    throw new Error("SUPABASE_URL is not the production Supabase project. " + jobName + " stopped.");
  }
}
