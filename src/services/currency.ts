export interface CurrencyContext {
  country: string | null;
  currency: string;
  base: 'USD';
  rates: Record<string, number>;
  source: 'live' | 'fallback';
  updatedAt: string;
}

export const COUNTRY_TO_CURRENCY: Record<string, string> = {
  ID: 'IDR',
  US: 'USD',
  SG: 'SGD',
  MY: 'MYR',
  JP: 'JPY',
  KR: 'KRW',
  GB: 'GBP',
  AU: 'AUD',
  CA: 'CAD',
  NZ: 'NZD',
  PH: 'PHP',
  TH: 'THB',
  VN: 'VND',
  IN: 'INR',
  CN: 'CNY',
  HK: 'HKD',
  TW: 'TWD',
  BR: 'BRL',
  MX: 'MXN',
  CH: 'CHF',
  AE: 'AED',
  SA: 'SAR',
  TR: 'TRY',
  AT: 'EUR', BE: 'EUR', CY: 'EUR', DE: 'EUR', EE: 'EUR', ES: 'EUR', FI: 'EUR',
  FR: 'EUR', GR: 'EUR', HR: 'EUR', IE: 'EUR', IT: 'EUR', LT: 'EUR', LU: 'EUR',
  LV: 'EUR', MT: 'EUR', NL: 'EUR', PT: 'EUR', SI: 'EUR', SK: 'EUR',
};

export const FALLBACK_USD_RATES: Record<string, number> = {
  USD: 1,
  IDR: 16200,
  EUR: 0.92,
  GBP: 0.79,
  SGD: 1.34,
  MYR: 4.45,
  JPY: 155,
  KRW: 1430,
  AUD: 1.56,
  CAD: 1.42,
  NZD: 1.73,
  PHP: 58,
  THB: 34.5,
  VND: 25400,
  INR: 85,
  CNY: 7.25,
  HKD: 7.78,
  TWD: 32.5,
  BRL: 6.0,
  MXN: 20.2,
  CHF: 0.89,
  AED: 3.67,
  SAR: 3.75,
  TRY: 35.2,
};

const ZERO_DECIMAL_CURRENCIES = new Set(['IDR', 'JPY', 'KRW', 'VND', 'TWD']);

const TIMEZONE_TO_COUNTRY: Record<string, string> = {
  'Asia/Jakarta': 'ID',
  'Asia/Pontianak': 'ID',
  'Asia/Makassar': 'ID',
  'Asia/Jayapura': 'ID',
  'Asia/Singapore': 'SG',
  'Asia/Kuala_Lumpur': 'MY',
  'Asia/Kuching': 'MY',
  'Asia/Tokyo': 'JP',
  'Asia/Seoul': 'KR',
  'Asia/Manila': 'PH',
  'Asia/Bangkok': 'TH',
  'Asia/Ho_Chi_Minh': 'VN',
  'Asia/Saigon': 'VN',
  'Asia/Kolkata': 'IN',
  'Asia/Shanghai': 'CN',
  'Asia/Hong_Kong': 'HK',
  'Asia/Taipei': 'TW',
  'Asia/Dubai': 'AE',
  'Asia/Riyadh': 'SA',
  'Europe/London': 'GB',
  'Europe/Berlin': 'DE',
  'Europe/Paris': 'FR',
  'Europe/Amsterdam': 'NL',
  'Europe/Madrid': 'ES',
  'Europe/Rome': 'IT',
  'Europe/Zurich': 'CH',
  'Europe/Istanbul': 'TR',
  'Australia/Sydney': 'AU',
  'Australia/Melbourne': 'AU',
  'Australia/Brisbane': 'AU',
  'Australia/Perth': 'AU',
  'Pacific/Auckland': 'NZ',
  'America/Toronto': 'CA',
  'America/Vancouver': 'CA',
  'America/Sao_Paulo': 'BR',
  'America/Mexico_City': 'MX',
  'America/New_York': 'US',
  'America/Chicago': 'US',
  'America/Denver': 'US',
  'America/Los_Angeles': 'US',
};

export function detectBrowserCountryFallback(): string | null {
  try {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (tz && TIMEZONE_TO_COUNTRY[tz]) {
      return TIMEZONE_TO_COUNTRY[tz];
    }
  } catch {
    // Ignore Intl errors in restricted environments.
  }

  try {
    const lang = typeof navigator !== 'undefined' ? navigator.language : '';
    const region = lang.split(/[-_]/)[1]?.toUpperCase();
    if (region && COUNTRY_TO_CURRENCY[region]) {
      return region;
    }
    if (lang.toLowerCase().startsWith('id')) return 'ID';
    if (lang.toLowerCase().startsWith('ja')) return 'JP';
    if (lang.toLowerCase().startsWith('ko')) return 'KR';
  } catch {
    // Ignore navigator errors.
  }

  return null;
}

export function currencyForCountry(country: string | null | undefined): string {
  if (!country) return 'USD';
  return COUNTRY_TO_CURRENCY[country.toUpperCase()] ?? 'USD';
}

export function createFallbackCurrencyContext(countryOverride?: string | null): CurrencyContext {
  const country = countryOverride ?? detectBrowserCountryFallback();
  return {
    country,
    currency: currencyForCountry(country),
    base: 'USD',
    rates: { ...FALLBACK_USD_RATES },
    source: 'fallback',
    updatedAt: new Date().toISOString(),
  };
}

export function getUsdToIdrRate(rates?: Record<string, number>): number {
  const val = rates?.IDR;
  return typeof val === 'number' && Number.isFinite(val) && val > 0
    ? val
    : FALLBACK_USD_RATES.IDR;
}

export function convertIdrToUsd(idr: number, rates?: Record<string, number>): number {
  if (!Number.isFinite(idr) || idr <= 0) return 0;
  const usdToIdr = getUsdToIdrRate(rates);
  const rawUsd = idr / usdToIdr;
  return Math.max(0.5, Math.round(rawUsd * 100) / 100);
}

export function convertUsdToIdr(usd: number, rates?: Record<string, number>): number {
  if (!Number.isFinite(usd) || usd <= 0) return 0;
  const usdToIdr = getUsdToIdrRate(rates);
  const rawIdr = usd * usdToIdr;
  const step = rawIdr >= 5000 ? 500 : 100;
  return Math.max(1000, Math.round(rawIdr / step) * step);
}

export function formatCurrencyAmount(amount: number, currency: string): string {
  const code = currency.toUpperCase();
  const isZeroDec = ZERO_DECIMAL_CURRENCIES.has(code);
  const locale = code === 'IDR' ? 'id-ID' : 'en-US';
  try {
    return new Intl.NumberFormat(locale, {
      style: 'currency',
      currency: code,
      minimumFractionDigits: isZeroDec ? 0 : 2,
      maximumFractionDigits: isZeroDec ? 0 : 2,
    }).format(amount);
  } catch {
    return `${code} ${isZeroDec ? Math.round(amount) : amount.toFixed(2)}`;
  }
}

export function getCountryName(countryCode: string | null | undefined): string | null {
  if (!countryCode) return null;
  const code = countryCode.toUpperCase();
  try {
    const dn = new Intl.DisplayNames(['en'], { type: 'region' });
    return dn.of(code) ?? code;
  } catch {
    return code;
  }
}

export interface LocalPriceEstimate {
  currency: string;
  amount: number;
  formatted: string;
  isExactBillingCurrency: boolean;
}

/**
 * Computes the viewer's local currency representation for a creator tier.
 * If the viewer's currency matches an enabled billing currency (IDR or USD), returns the exact
 * billing price; otherwise converts from USD (or IDR if USD is disabled) using the active rate table.
 */
export function resolveViewerLocalPrice(
  tier: { priceIdr: number; priceUsdCents: number },
  ctx: CurrencyContext,
): LocalPriceEstimate | null {
  const target = ctx.currency.toUpperCase();
  const rateToTarget = ctx.rates[target];

  if (target === 'IDR' && tier.priceIdr > 0) {
    return {
      currency: 'IDR',
      amount: tier.priceIdr,
      formatted: formatCurrencyAmount(tier.priceIdr, 'IDR'),
      isExactBillingCurrency: true,
    };
  }
  if (target === 'USD' && tier.priceUsdCents > 0) {
    const usd = tier.priceUsdCents / 100;
    return {
      currency: 'USD',
      amount: usd,
      formatted: formatCurrencyAmount(usd, 'USD'),
      isExactBillingCurrency: true,
    };
  }

  if (!rateToTarget || !Number.isFinite(rateToTarget) || rateToTarget <= 0) {
    return null;
  }

  let usdValue = 0;
  if (tier.priceUsdCents > 0) {
    usdValue = tier.priceUsdCents / 100;
  } else if (tier.priceIdr > 0) {
    usdValue = tier.priceIdr / getUsdToIdrRate(ctx.rates);
  } else {
    return null;
  }

  const converted = usdValue * rateToTarget;
  return {
    currency: target,
    amount: converted,
    formatted: formatCurrencyAmount(converted, target),
    isExactBillingCurrency: false,
  };
}
