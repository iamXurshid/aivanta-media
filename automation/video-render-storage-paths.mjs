export function validateClientStoragePath(clientId, objectPath) {
 const client=String(clientId||"");
 const value=String(objectPath||"");
 if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(client)) throw new Error("Client ID is invalid for private storage access.");
 if(!value || value.length>1024 || value.startsWith("/") || value.includes("\\\\") || /[%?#]/.test(value)) throw new Error("Private storage object path is invalid.");
 const parts=value.split("/");
 if(parts.length<2 || parts[0].toLowerCase()!==client.toLowerCase() || parts.some(part=>!part || part==="." || part===".." || !/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(part))) throw new Error("Private storage object path is outside the client workspace.");
 return value;
}


if(!URL_BASE||!SERVICE_KEY)throw new Error("SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required.");
// Production-only: the scheduled worker claims jobs and writes storage/DB, so it must not run against a test project.
assertProductionSupabaseUrl("Video render worker");
