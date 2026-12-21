import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { createScheduledDispatcher } = require("./_shared/internal-worker-dispatcher");
const worker = require("./meta-token-refresh");

export const config = { schedule: "17 4 * * *" };

export default createScheduledDispatcher("meta-token-refresh", worker);
