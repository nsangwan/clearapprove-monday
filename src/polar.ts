import { CLEARAPPROVE_BASE_URL, SUPPORT_EMAIL } from "./ui/marketplace";

export const DEFAULT_POLAR_PRO_CHECKOUT_URL =
  "https://buy.polar.sh/polar_cl_n7yxjMAJAe3HSoEe5uJd2fJhS8vAIMr0fSavE0zvujR";

export const DEFAULT_POLAR_ENTERPRISE_CHECKOUT_URL =
  "https://buy.polar.sh/polar_cl_W2z65TrDpHjlyPTM1ALZXKWop2Wgfx4hNHxjd20aGYm";

export const WISE_B2B_INVOICE_URL = `${CLEARAPPROVE_BASE_URL}/?upgrade=wise`;

export const BILLING_CURRENCIES = ["USD", "EUR", "GBP", "CAD"] as const;
export type BillingCurrency = (typeof BILLING_CURRENCIES)[number];

const ALLOWED_POLAR_HOSTS = new Set(["buy.polar.sh", "sandbox.polar.sh"]);

export interface PolarEnvBindings {
  POLAR_WEBHOOK_SECRET?: string;
  POLAR_CHECKOUT_PRO_URL?: string;
  POLAR_CHECKOUT_ENTERPRISE_URL?: string;
  POLAR_CHECKOUT_URL?: string;
}

export interface CheckoutConfigResponse {
  checkout: {
    pro: string | null;
    enterprise: string | null;
    wiseB2b: string;
  };
  plans: {
    pro: {
      name: string;
      priceUsdMonthly: number;
      checkoutUrl: string | null;
    };
    enterprise: {
      name: string;
      priceUsdMonthly: number;
      checkoutUrl: string | null;
    };
  };
  currencies: BillingCurrency[];
}

export interface UpgradeMetadata {
  guidance: string;
  activation: string;
  pro: {
    name: string;
    price: string;
    priceUsdMonthly: number;
    checkoutUrl: string | null;
    startUrl: string | null;
  };
  enterprise: {
    name: string;
    price: string;
    priceUsdMonthly: number;
    checkoutUrl: string | null;
    startUrl: string | null;
  };
  wiseB2b: {
    name: string;
    invoiceUrl: string;
  };
  pricingUrl: string;
}

export function validatePolarCheckoutUrl(value?: string | null): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (
      parsed.protocol !== "https:" ||
      !ALLOWED_POLAR_HOSTS.has(parsed.hostname.toLowerCase()) ||
      parsed.username ||
      parsed.password ||
      parsed.port ||
      parsed.pathname.length <= 1
    ) {
      return null;
    }
    return parsed.href;
  } catch {
    return null;
  }
}

export function resolvePolarProCheckoutUrl(env?: PolarEnvBindings): string | null {
  const explicitRaw = env?.POLAR_CHECKOUT_PRO_URL?.trim() || env?.POLAR_CHECKOUT_URL?.trim();
  if (explicitRaw) {
    return validatePolarCheckoutUrl(explicitRaw);
  }
  return DEFAULT_POLAR_PRO_CHECKOUT_URL;
}

export function resolvePolarEnterpriseCheckoutUrl(env?: PolarEnvBindings): string | null {
  const explicitRaw = env?.POLAR_CHECKOUT_ENTERPRISE_URL?.trim();
  if (explicitRaw) {
    return validatePolarCheckoutUrl(explicitRaw);
  }
  return DEFAULT_POLAR_ENTERPRISE_CHECKOUT_URL;
}

export function resolveCheckoutConfig(env?: PolarEnvBindings): CheckoutConfigResponse {
  const pro = resolvePolarProCheckoutUrl(env);
  const enterprise = resolvePolarEnterpriseCheckoutUrl(env);

  return {
    checkout: {
      pro,
      enterprise,
      wiseB2b: WISE_B2B_INVOICE_URL,
    },
    plans: {
      pro: {
        name: "ClearApprove Pro",
        priceUsdMonthly: 19,
        checkoutUrl: pro,
      },
      enterprise: {
        name: "ClearApprove Enterprise",
        priceUsdMonthly: 79,
        checkoutUrl: enterprise,
      },
    },
    currencies: [...BILLING_CURRENCIES],
  };
}

export function activationInstructions(env?: PolarEnvBindings) {
  return env?.POLAR_WEBHOOK_SECRET?.trim()
    ? `Enter your numeric monday.com account ID at Polar checkout and reload the signed-in board after payment. If the field is missing, contact ${SUPPORT_EMAIL} before paying.`
    : `Automatic activation is unavailable. Contact ${SUPPORT_EMAIL} with your monday.com account ID before paying.`;
}

export function buildUpgradeMetadata(
  env?: PolarEnvBindings,
  origin = CLEARAPPROVE_BASE_URL
): UpgradeMetadata {
  const config = resolveCheckoutConfig(env);
  return {
    guidance: "Deterministic MCP calls are free. For more monday.com users or monthly AI tokens, review activation before opening a plan’s startUrl.",
    activation: activationInstructions(env),
    pro: {
      name: "ClearApprove Pro",
      price: "$19/mo",
      priceUsdMonthly: 19,
      checkoutUrl: config.checkout.pro,
      startUrl: config.checkout.pro ? `${origin}/checkout/pro` : null,
    },
    enterprise: {
      name: "ClearApprove Enterprise",
      price: "$79/mo",
      priceUsdMonthly: 79,
      checkoutUrl: config.checkout.enterprise,
      startUrl: config.checkout.enterprise ? `${origin}/checkout/enterprise` : null,
    },
    wiseB2b: {
      name: "Wise B2B Invoice",
      invoiceUrl: `${origin}/?upgrade=wise`,
    },
    pricingUrl: `${origin}/pricing`,
  };
}
