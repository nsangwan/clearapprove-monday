const ZERO_DECIMAL_CURRENCIES = new Set(["JPY", "KRW", "VND"]);

export function isZeroDecimalCurrency(currency: string | null | undefined): boolean {
  return ZERO_DECIMAL_CURRENCIES.has((currency ?? "USD").toUpperCase());
}

export function minorUnitsToMajor(minorUnits: number, currency: string): number {
  return isZeroDecimalCurrency(currency)
    ? minorUnits
    : Number((minorUnits / 100).toFixed(2));
}

export function formatMinorUnits(
  minorUnits: number | null,
  currency: string = "USD",
  options?: { signed?: boolean }
): string {
  if (minorUnits === null) return "N/A";
  const ccy = (currency || "USD").toUpperCase();
  const sign = minorUnits < 0 ? "-" : options?.signed && minorUnits > 0 ? "+" : "";
  const abs = Math.abs(minorUnits);
  const sym = ccy === "EUR" ? "€" : ccy === "GBP" ? "£" : ccy === "JPY" ? "¥" : "$";
  if (isZeroDecimalCurrency(ccy)) {
    return `${sign}${sym}${abs.toLocaleString("en-US")} ${ccy}`;
  }
  const whole = Math.floor(abs / 100);
  const rem = abs % 100;
  const frac = rem === 0 ? "" : `.${String(rem).padStart(2, "0")}`;
  return `${sign}${sym}${whole.toLocaleString("en-US")}${frac} ${ccy}`;
}
