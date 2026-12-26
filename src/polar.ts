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
    pro: string;
    enterprise: string;
    wiseB2b: string;
  };
  plans: {
    pro: {
      name: string;
      priceUsdMonthly: number;
      checkoutUrl: string;
    };
    enterprise: {
      name: string;
      priceUsdMonthly: number;
      checkoutUrl: string;
    };
  };
  currencies: BillingCurrency[];
}

export interface UpgradeMetadata {
  guidance: string;
  activation: string;
  recovery: { guidance: string; contactUrl: string };
  pro: {
    name: string;
    price: string;
    priceUsdMonthly: number;
    checkoutUrl: string;
    startUrl: string;
  };
  enterprise: {
    name: string;
    price: string;
    priceUsdMonthly: number;
    checkoutUrl: string;
    startUrl: string;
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

export function checkoutTarget(env: PolarEnvBindings, plan: "pro" | "enterprise") {
  return validatePolarCheckoutUrl(plan === "pro"
    ? env.POLAR_CHECKOUT_PRO_URL?.trim() || env.POLAR_CHECKOUT_URL
    : env.POLAR_CHECKOUT_ENTERPRISE_URL);
}

export function resolveCheckoutConfig(origin = CLEARAPPROVE_BASE_URL): CheckoutConfigResponse {
  const pro = `${origin}/checkout/pro`;
  const enterprise = `${origin}/checkout/enterprise`;

  return {
    checkout: {
      pro,
      enterprise,
      wiseB2b: `${origin}/?upgrade=wise`,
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
  const config = resolveCheckoutConfig(origin);
  return {
    guidance: `MCP calls are free. For more monday.com users or a higher monthly AI allowance, review activation and check out with Polar: Pro $19/mo ${config.checkout.pro} or Enterprise $79/mo ${config.checkout.enterprise}. Request a Wise B2B invoice: ${config.checkout.wiseB2b}`,
    activation: activationInstructions(env),
    recovery: {
      guidance: "Already paid? Reload your board. If access is missing, send support your Polar receipt and monday.com account ID.",
      contactUrl: `mailto:${SUPPORT_EMAIL}?subject=ClearApprove%20receipt%20and%20access`,
    },
    pro: {
      name: "ClearApprove Pro",
      price: "$19/mo",
      priceUsdMonthly: 19,
      checkoutUrl: config.checkout.pro,
      startUrl: config.checkout.pro,
    },
    enterprise: {
      name: "ClearApprove Enterprise",
      price: "$79/mo",
      priceUsdMonthly: 79,
      checkoutUrl: config.checkout.enterprise,
      startUrl: config.checkout.enterprise,
    },
    wiseB2b: {
      name: "Wise B2B Invoice",
      invoiceUrl: `${origin}/?upgrade=wise`,
    },
    pricingUrl: `${origin}/pricing`,
  };
}
