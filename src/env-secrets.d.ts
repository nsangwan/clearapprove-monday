// Optional Wrangler secrets / vars configured in production.
// Merged onto the generated `Env` interface from `wrangler types` without duplicating config bindings.
interface Env {
  OPS_EVAL_INGEST_TOKEN?: string;
  MONDAY_SIGNING_SECRET?: string;
  MONDAY_API_TOKEN?: string;
  POLAR_WEBHOOK_SECRET?: string;
  POLAR_CHECKOUT_URL?: string;
}
