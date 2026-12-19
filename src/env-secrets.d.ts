// Optional Wrangler secrets / vars configured in production.
// Merged onto the generated `Env` interface from `wrangler types` without duplicating config bindings.
interface Env {
  MONDAY_SIGNING_SECRET?: string;
  MONDAY_API_TOKEN?: string;
  POLAR_CHECKOUT_PRO_URL?: string;
  POLAR_CHECKOUT_ENTERPRISE_URL?: string;
  POLAR_CHECKOUT_URL?: string;
}
