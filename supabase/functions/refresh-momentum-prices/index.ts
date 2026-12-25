// Refresh quotes for the live Momentum current-week tickers only.
// Reads the 3 picks from momentum_week_current_picks each run, so ticker
// changes / week close are picked up automatically.

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.1';
import { decryptApiKey, hexToBytes } from '../_stock_impl/crypto.ts';
import {
  AlphaVantageProvider,
  FinnhubProvider,
  FmpProvider,
  type MarketDataProvider,
  PolygonProvider,
  TwelveDataProvider,
  YahooFinanceProvider,
} from '../_stock_impl/providers.ts';

const PRICE_TABLES = ['mega_caps', 'other_stocks', 'sectors', 'market_segments'] as const;

type DbPick = {
  id: string;
  ticker: string | null;
  direction: string | null;
  week_open: number | null;
  return_5d: number | null;
  return_stop_loss: number | null;
};

function coerceBytes(v: unknown): Uint8Array {
  if (v instanceof Uint8Array) return v;
  if (typeof v === 'string') return hexToBytes(v);
  throw new Error('Unexpected bytea value type.');
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function computeReturn5d(
  weekOpen: number | null,
  price: number,
  direction: string | null,
): number | null {
  const dir = (direction ?? '').trim().toLowerCase();
  if (weekOpen == null || !Number.isFinite(weekOpen) || weekOpen === 0) return null;
  if (dir === 'long') return price / weekOpen - 1;
  if (dir === 'short') return weekOpen / price - 1;
  return null;
}

async function loadProviders(
  db: ReturnType<typeof createClient>,
  masterKey: string | undefined,
): Promise<MarketDataProvider[]> {
  const providers: MarketDataProvider[] = [];
  if (masterKey) {
    const { data: keys } = await db
      .from('api_keys')
      .select('provider, key_ciphertext, key_iv, key_auth_tag, is_active')
      .eq('is_active', true);
    for (const row of keys ?? []) {
      try {
        const raw = await decryptApiKey(
          coerceBytes(row.key_ciphertext),
          coerceBytes(row.key_iv),
          coerceBytes(row.key_auth_tag),
          masterKey,
        );
        if (row.provider === 'finnhub') providers.push(new FinnhubProvider(raw));
        else if (row.provider === 'twelve_data') providers.push(new TwelveDataProvider(raw));
        else if (row.provider === 'fmp') providers.push(new FmpProvider(raw));
        else if (row.provider === 'alpha_vantage') providers.push(new AlphaVantageProvider(raw));
        else if (row.provider === 'polygon') providers.push(new PolygonProvider(raw));
        else if (row.provider === 'yahoo') providers.push(new YahooFinanceProvider(raw));
      } catch (e) {
        console.warn('[momentum-prices] key decrypt failed', row.provider, e);
      }
    }
  }

  const { data: cfg } = await db
    .from('admin_api_config')
    .select('preferred_provider')
    .eq('id', 1)
    .maybeSingle();
  const preferred =
    typeof cfg?.preferred_provider === 'string' ? cfg.preferred_provider.toLowerCase() : null;

  providers.sort((a, b) => {
    if (preferred && a.name === preferred) return -1;
    if (preferred && b.name === preferred) return 1;
    if (a.name === 'finnhub') return -1;
    if (b.name === 'finnhub') return 1;
    return 0;
  });

  if (!providers.some((p) => p.name === 'yahoo')) {
    providers.push(new YahooFinanceProvider(''));
  }
  return providers;
}

async function fetchQuote(
  providers: MarketDataProvider[],
  ticker: string,
): Promise<{ price: number; provider: string } | null> {
  for (const provider of providers) {
    try {
      const quote = await provider.getQuote(ticker);
      const price = quote?.currentPrice;
      if (price != null && Number.isFinite(price) && price > 0) {
        return { price, provider: provider.name };
      }
    } catch (e) {
      console.warn('[momentum-prices] quote failed', { ticker, provider: provider.name, err: String(e) });
    }
  }
  return null;
}

async function syncCollectedPrice(
  db: ReturnType<typeof createClient>,
  ticker: string,
  price: number,
  fetchedAt: string,
): Promise<void> {
  await Promise.all(
    PRICE_TABLES.map(async (table) => {
      const { error } = await db
        .from(table)
        .update({ daily_current_price: price, last_updated: fetchedAt })
        .ilike('ticker', ticker);
      if (error) {
        console.warn('[momentum-prices] collected price update failed', { table, ticker, error: error.message });
      }
    }),
  );
}

Deno.serve(async (req) => {
  const started = Date.now();
  const secret = Deno.env.get('EDGE_FN_SECRET');
  const provided = req.headers.get('x-edge-secret');
  const authHeader = req.headers.get('authorization') ?? '';
  const bearer = authHeader.toLowerCase().startsWith('bearer ') ? authHeader.slice(7).trim() : '';
  const hasSecretAuth = Boolean(secret) && provided === secret;
  const hasBearerAuth = bearer.length > 20;
  if (!hasSecretAuth && !hasBearerAuth) {
    return json({ error: 'Unauthorized' }, 401);
  }

  const supabaseUrl = Deno.env.get('SUPABASE_URL');
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!supabaseUrl || !serviceRoleKey) {
    return json({ error: 'Supabase env missing.' }, 500);
  }

  let triggeredBy = hasBearerAuth ? 'admin' : 'cron';
  try {
    const body = await req.json().catch(() => ({} as Record<string, unknown>));
    if (typeof (body as { triggered_by?: unknown }).triggered_by === 'string') {
      triggeredBy = String((body as { triggered_by: string }).triggered_by).slice(0, 64);
    }
  } catch {
    /* no body is fine */
  }

  const db = createClient(supabaseUrl, serviceRoleKey, { auth: { persistSession: false } });
  const { data: picks, error: pickErr } = await db
    .from('momentum_week_current_picks')
    .select('id, ticker, direction, week_open, return_5d, return_stop_loss')
    .eq('week_id', 1);
  if (pickErr) return json({ error: pickErr.message }, 500);

  const rows = (picks ?? []) as DbPick[];
  const tickers = [
    ...new Set(
      rows
        .map((p) => (p.ticker ?? '').trim().toUpperCase())
        .filter((t) => t.length > 0),
    ),
  ];

  if (tickers.length === 0) {
    return json({
      ok: true,
      triggeredBy,
      tickers: [],
      updated: [],
      failed: [],
      durationMs: Date.now() - started,
    });
  }

  const providers = await loadProviders(db, Deno.env.get('APP_ENCRYPTION_KEY') ?? undefined);
  const quotes = new Map<string, { price: number; provider: string }>();
  const failed: string[] = [];

  for (const ticker of tickers) {
    const quote = await fetchQuote(providers, ticker);
    if (!quote) {
      failed.push(ticker);
      continue;
    }
    quotes.set(ticker, quote);
  }

  const updated: Array<{ ticker: string; price: number; provider: string }> = [];
  const now = new Date().toISOString();

  for (const pick of rows) {
    const ticker = (pick.ticker ?? '').trim().toUpperCase();
    if (!ticker) continue;
    const quote = quotes.get(ticker);
    if (!quote) continue;

    const weekOpen = pick.week_open == null ? null : Number(pick.week_open);
    const computed5d = computeReturn5d(weekOpen, quote.price, pick.direction);
    const prior5 = pick.return_5d == null ? null : Number(pick.return_5d);
    const priorStop = pick.return_stop_loss == null ? null : Number(pick.return_stop_loss);
    const hadOverride =
      priorStop != null &&
      prior5 != null &&
      Number.isFinite(priorStop) &&
      Number.isFinite(prior5) &&
      Math.abs(priorStop - prior5) > 1e-9;

    const { error: upErr } = await db
      .from('momentum_week_current_picks')
      .update({
        current_price: quote.price,
        return_5d: computed5d,
        return_stop_loss: hadOverride ? priorStop : computed5d,
        updated_at: now,
      })
      .eq('id', pick.id);
    if (upErr) {
      failed.push(ticker);
      console.warn('[momentum-prices] pick update failed', { ticker, error: upErr.message });
      continue;
    }
    updated.push({ ticker, price: quote.price, provider: quote.provider });
  }

  for (const [ticker, quote] of quotes) {
    await syncCollectedPrice(db, ticker, quote.price, now);
  }

  if (updated.length > 0) {
    await db
      .from('momentum_week_current')
      .update({ updated_at: now })
      .eq('id', 1);
  }

  console.info('[momentum-prices] done', { triggeredBy, tickers, updated, failed });
  return json({
    ok: failed.length === 0,
    triggeredBy,
    tickers,
    updated,
    failed: [...new Set(failed)],
    durationMs: Date.now() - started,
  });
});
