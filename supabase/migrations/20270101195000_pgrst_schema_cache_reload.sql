-- Reload PostgREST after the AI provider rate RPCs are created or replaced.
-- This prevents a stale schema cache from resolving the RPC using an older argument signature.
NOTIFY pgrst, 'reload schema';
