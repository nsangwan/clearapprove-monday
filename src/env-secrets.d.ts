// Optional Wrangler secrets configured via `wrangler secret put` in production.
// Merged onto the generated `Env` interface from `wrangler types` without duplicating config bindings.
interface Env {
  MONDAY_SIGNING_SECRET?: string;
  MONDAY_API_TOKEN?: string;
}
