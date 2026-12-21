import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { createScheduledDispatcher } = require("./_shared/internal-worker-dispatcher");
const worker = require("./video-batch-worker");

export const config = { schedule: "*/10 * * * *" };

export default createScheduledDispatcher("video-batch-worker", worker);
