import { afterEach, describe, expect, it, vi } from 'vitest';
import { onRequestGet as providersGet } from '../../functions/api/auth/providers.ts';
import { onRequestGet as currencyGet } from '../../functions/api/payments/currency.ts';
import {
  convertIdrToUsd,
  convertUsdToIdr,
  createFallbackCurrencyContext,
  resolveViewerLocalPrice,
} from '../../src/services/currency.ts';

describe('Currency auto-detection & conversion', () => {
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it('detects viewer country from CF-IPCountry in /api/auth/providers and /api/payments/currency', async () => {
    globalThis.fetch = vi.fn().mockRejectedValue(new Error('offline')) as typeof fetch;

    const provRes = await providersGet({
      request: new Request('https://gurat.pages.dev/api/auth/providers', {
        headers: { 'CF-IPCountry': 'SG' },
      }),
      env: {},
      params: {},
    });
    expect(provRes.status).toBe(200);
    const provData = (await provRes.json()) as { viewerCountry: string | null };
    expect(provData.viewerCountry).toBe('SG');

    for (const [country, expectedCurrency] of [
      ['ID', 'IDR'],
      ['SG', 'SGD'],
      ['JP', 'JPY'],
      ['DE', 'EUR'],
      ['GB', 'GBP'],
      ['US', 'USD'],
    ] as const) {
      const res = await currencyGet({
        request: new Request('https://gurat.pages.dev/api/payments/currency', {
          headers: { 'CF-IPCountry': country },
        }),
        env: {},
        params: {},
      });
      expect(res.status).toBe(200);
      expect(res.headers.get('Vary')).toContain('CF-IPCountry');
      const json = (await res.json()) as {
        country: string | null;
        currency: string;
        rates: Record<string, number>;
      };
      expect(json.country).toBe(country);
      expect(json.currency).toBe(expectedCurrency);
      expect(json.rates[expectedCurrency]).toBeGreaterThan(0);
    }
  });

  it('converts IDR <-> USD bidirectionally and computes local currency estimates', () => {
    const rates = { USD: 1, IDR: 16000, SGD: 1.35, JPY: 150 };
    expect(convertIdrToUsd(32000, rates)).toBe(2);
    expect(convertUsdToIdr(3, rates)).toBe(48000);

    const sgCtx = {
      ...createFallbackCurrencyContext('SG'),
      country: 'SG',
      currency: 'SGD',
      rates,
    };
    const sgPrice = resolveViewerLocalPrice({ priceIdr: 48000, priceUsdCents: 300 }, sgCtx);
    expect(sgPrice?.currency).toBe('SGD');
    expect(sgPrice?.isExactBillingCurrency).toBe(false);
    expect(sgPrice?.amount).toBeCloseTo(4.05, 2);

    const idCtx = {
      ...createFallbackCurrencyContext('ID'),
      country: 'ID',
      currency: 'IDR',
      rates,
    };
    const idPrice = resolveViewerLocalPrice({ priceIdr: 48000, priceUsdCents: 300 }, idCtx);
    expect(idPrice?.currency).toBe('IDR');
    expect(idPrice?.isExactBillingCurrency).toBe(true);
    expect(idPrice?.amount).toBe(48000);
  });
});
