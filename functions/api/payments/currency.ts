import { jsonResponse } from '../_lib/security.ts';
import type { PagesContext } from '../_lib/types.ts';

const COUNTRY_TO_CURRENCY: Record<string, string> = {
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
  // Eurozone
  AT: 'EUR', BE: 'EUR', CY: 'EUR', DE: 'EUR', EE: 'EUR', ES: 'EUR', FI: 'EUR',
  FR: 'EUR', GR: 'EUR', HR: 'EUR', IE: 'EUR', IT: 'EUR', LT: 'EUR', LU: 'EUR',
  LV: 'EUR', MT: 'EUR', NL: 'EUR', PT: 'EUR', SI: 'EUR', SK: 'EUR',
};

const SUPPORTED_CURRENCIES = [
  'USD', 'IDR', 'EUR', 'GBP', 'SGD', 'MYR', 'JPY', 'KRW', 'AUD', 'CAD', 'NZD',
  'PHP', 'THB', 'VND', 'INR', 'CNY', 'HKD', 'TWD', 'BRL', 'MXN', 'CHF', 'AED',
  'SAR', 'TRY',
] as const;

// Static fallback rates relative to 1 USD when upstream rate API is unreachable.
const FALLBACK_USD_RATES: Record<string, number> = {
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

const CACHE_TTL_MS = 6 * 60 * 60 * 1000; // 6 hours
let cachedRates: { rates: Record<string, number>; updatedAt: string; fetchedAt: number } | null = null;

function extractCountry(request: Request): string | null {
  const cfCountry = (request as Request & { cf?: { country?: unknown } }).cf?.country;
  const headerCountry = request.headers.get('CF-IPCountry');
  const raw = typeof cfCountry === 'string' ? cfCountry : headerCountry;
  if (!raw) return null;
  const code = raw.trim().toUpperCase();
  if (!/^[A-Z]{2}$/.test(code) || code === 'XX' || code === 'T1') return null;
  return code;
}

async function loadUsdRates(): Promise<{
  rates: Record<string, number>;
  source: 'live' | 'fallback';
  updatedAt: string;
}> {
  const now = Date.now();
  if (cachedRates && now - cachedRates.fetchedAt < CACHE_TTL_MS) {
    return {
      rates: cachedRates.rates,
      source: 'live',
      updatedAt: cachedRates.updatedAt,
    };
  }

  try {
    const resp = await fetch('https://open.er-api.com/v6/latest/USD', {
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(3500),
    });
    if (resp.ok) {
      const data = (await resp.json()) as {
        result?: string;
        time_last_update_utc?: string;
        rates?: Record<string, unknown>;
      };
      if (data.result === 'success' && data.rates && typeof data.rates === 'object') {
        const filtered: Record<string, number> = { ...FALLBACK_USD_RATES };
        for (const code of SUPPORTED_CURRENCIES) {
          const val = data.rates[code];
          if (typeof val === 'number' && Number.isFinite(val) && val > 0) {
            filtered[code] = val;
          }
        }
        filtered.USD = 1;
        const updatedAt =
          typeof data.time_last_update_utc === 'string'
            ? new Date(data.time_last_update_utc).toISOString()
            : new Date(now).toISOString();
        cachedRates = { rates: filtered, updatedAt, fetchedAt: now };
        return { rates: filtered, source: 'live', updatedAt };
      }
    }
  } catch {
    // Fall back cleanly if the upstream exchange-rate service is unavailable.
  }

  return {
    rates: { ...FALLBACK_USD_RATES },
    source: 'fallback',
    updatedAt: new Date(now).toISOString(),
  };
}

export async function onRequestGet({ request }: PagesContext): Promise<Response> {
  const country = extractCountry(request);
  const currency = (country && COUNTRY_TO_CURRENCY[country]) || 'USD';
  const rateInfo = await loadUsdRates();

  return jsonResponse(
    {
      country,
      currency,
      base: 'USD',
      rates: rateInfo.rates,
      source: rateInfo.source,
      updatedAt: rateInfo.updatedAt,
    },
    200,
    {
      // Private cache so Cloudflare edge never serves one country's currency to another country.
      'Cache-Control': 'private, max-age=1800',
      Vary: 'CF-IPCountry',
    },
  );
}
