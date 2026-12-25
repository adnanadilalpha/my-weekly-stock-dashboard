import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import { applyPriceToPickFields } from '@/lib/momentum/collected-prices';

const PRICE_TABLES = ['mega_caps', 'other_stocks', 'sectors', 'market_segments'] as const;

type DbPick = {
  id: string;
  ticker: string | null;
  direction: string | null;
  week_open: number | null;
  return_5d: number | null;
  return_stop_loss: number | null;
};

async function fetchYahooPrice(ticker: string): Promise<number | null> {
  const sym = ticker.trim().toUpperCase();
  if (!sym) return null;
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(sym)}?interval=1d&range=5d`;
  try {
    const r = await fetch(url, {
      signal: AbortSignal.timeout(12_000),
      headers: {
        'User-Agent': 'Mozilla/5.0',
        Accept: 'application/json',
      },
    });
    if (!r.ok) return null;
    const j = (await r.json()) as {
      chart?: { result?: Array<{ meta?: { regularMarketPrice?: number } }> };
    };
    const price = j.chart?.result?.[0]?.meta?.regularMarketPrice;
    return price != null && Number.isFinite(price) && price > 0 ? price : null;
  } catch {
    return null;
  }
}

async function invokeEdgeRefresh(admin: SupabaseClient): Promise<boolean> {
  const edgeSecret = process.env.EDGE_FN_SECRET;
  if (!edgeSecret) return false;
  try {
    const { data, error } = await admin.functions.invoke('refresh-momentum-prices', {
      body: { triggered_by: 'admin' },
      headers: { 'x-edge-secret': edgeSecret },
    });
    if (error) return false;
    const body = (data ?? {}) as { ok?: boolean };
    return body.ok === true;
  } catch {
    return false;
  }
}

async function syncCollectedPrice(
  admin: SupabaseClient,
  ticker: string,
  price: number,
  fetchedAt: string
): Promise<void> {
  await Promise.all(
    PRICE_TABLES.map(async (table) => {
      const { error } = await admin
        .from(table)
        .update({ daily_current_price: price, last_updated: fetchedAt })
        .ilike('ticker', ticker);
      if (error) {
        console.warn('[momentum] collected price update failed', table, ticker, error.message);
      }
    })
  );
}

/** Live-quote refresh for whatever 3 tickers are on the current Momentum week. */
export async function refreshMomentumCurrentWeekPrices(
  admin: SupabaseClient
): Promise<{ ok: boolean; failed: string[] }> {
  if (await invokeEdgeRefresh(admin)) {
    return { ok: true, failed: [] };
  }

  const { data: picks, error } = await admin
    .from('momentum_week_current_picks')
    .select('id, ticker, direction, week_open, return_5d, return_stop_loss')
    .eq('week_id', 1);
  if (error) throw new Error(error.message);

  const rows = (picks ?? []) as DbPick[];
  const failed: string[] = [];
  const now = new Date().toISOString();
  let updated = 0;

  for (const pick of rows) {
    const ticker = (pick.ticker ?? '').trim().toUpperCase();
    if (!ticker) continue;
    const price = await fetchYahooPrice(ticker);
    if (price == null) {
      failed.push(ticker);
      continue;
    }
    const next = applyPriceToPickFields(
      {
        direction: pick.direction,
        weekOpen: pick.week_open == null ? null : Number(pick.week_open),
        return5d: pick.return_5d == null ? null : Number(pick.return_5d),
        returnStopLoss: pick.return_stop_loss == null ? null : Number(pick.return_stop_loss),
      },
      price
    );
    const { error: upErr } = await admin
      .from('momentum_week_current_picks')
      .update({
        current_price: next.currentPrice,
        return_5d: next.return5d,
        return_stop_loss: next.returnStopLoss,
        updated_at: now,
      })
      .eq('id', pick.id);
    if (upErr) {
      failed.push(ticker);
      continue;
    }
    await syncCollectedPrice(admin, ticker, price, now);
    updated += 1;
  }

  if (updated > 0) {
    await admin.from('momentum_week_current').update({ updated_at: now }).eq('id', 1);
  }

  return { ok: failed.length === 0, failed };
}
