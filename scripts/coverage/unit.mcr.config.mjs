// MCR config for the vitest run in `npm run coverage:all` (vitest-monocart-coverage provider, see
// vitest.config.ts). It keeps raw V8 data for scripts/coverage/merge.mjs.
import { suiteCoverageOptions } from "./options.mjs";

export default { ...suiteCoverageOptions("unit"), cleanCache: true };
