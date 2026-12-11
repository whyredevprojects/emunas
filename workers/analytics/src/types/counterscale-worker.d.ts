/**
 * Type stub for `counterscale-worker`, which wrangler.jsonc `alias` (and vitest.config.ts) point at
 * `@counterscale/server/workers/app.ts`. tsconfig `paths` maps the name here, so our strict tsc
 * never type-checks Counterscale's own TypeScript. Only `fetch` is used: Counterscale's
 * `scheduled` (the R2 rollup) is never called.
 */
declare const handler: {
  fetch(request: Request, env: unknown, ctx: ExecutionContext): Promise<Response>;
};
export default handler;
