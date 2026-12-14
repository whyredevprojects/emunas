declare namespace Cloudflare {
  interface Env {
    DB: D1Database;
    RATE: RateLimit;
    TEST_MIGRATIONS: import("cloudflare:test").D1Migration[];
    CF_STORAGE_ENABLED: string;
    CF_AUTH_ENABLED: string;
    ACCESS_TEAM_DOMAIN: string;
    ACCESS_AUD: string;
    AE_PAGEVIEWS_DATASET: string;
    AE_EVENTS_DATASET: string;
    EMUNAS_DOMAIN: string;
    COLLECT_HOST: string;
    VERSION: string;
  }
}

// Vite `?raw` imports (test/config.test.ts reads wrangler.jsonc as text).
declare module "*?raw" {
  const text: string;
  export default text;
}
