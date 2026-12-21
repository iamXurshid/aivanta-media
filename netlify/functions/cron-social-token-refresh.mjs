import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { createScheduledDispatcher } = require("./_shared/internal-worker-dispatcher");
const worker = require("./social-token-refresh");

export const config = { schedule: "31 5 * * *" };

export default createScheduledDispatcher("social-token-refresh", worker);
