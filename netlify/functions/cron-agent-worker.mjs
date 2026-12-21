import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { createScheduledDispatcher } = require("./_shared/internal-worker-dispatcher");
const worker = require("./agent-worker");

export const config = { schedule: "*/5 * * * *" };

export default createScheduledDispatcher("agent-worker", worker);
