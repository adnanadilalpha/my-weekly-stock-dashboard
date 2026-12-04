import type { SupabaseClient } from '@supabase/supabase-js';
import { return5d } from './formulas';
import type { MomentumCurrentPick, MomentumDirection } from './types';

const PRICE_TABLES = ['mega_caps', 'other_stocks', 'sectors', 'market_segments'] as const;

/** Look up collected `daily_current_price` for tickers across stock tables. */
export async function lookupCollectedPrices(
  db: SupabaseClient,
  tickers: string[]
): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  const cleaned = [
    ...new Set(
      tickers
        .map((t) => t.trim().toUpperCase())
        .filter((t) => t.length > 0)
    ),
  ];
  if (cleaned.length === 0) return out;

  await Promise.all(
    PRICE_TABLES.map(async (table) => {
      const { data, error } = await db
        .from(table)
        .select('ticker, daily_current_price')
        .in('ticker', cleaned);
      if (error) {
        console.warn('[momentum] collected price lookup failed', table, error.message);
        return;
      }
      for (const row of data ?? []) {
        const ticker = String((row as { ticker?: unknown }).ticker ?? '')
          .trim()
          .toUpperCase();
        const price = Number((row as { daily_current_price?: unknown }).daily_current_price);
        if (!ticker || !Number.isFinite(price) || price <= 0) continue;
        // Prefer first hit; mega_caps is listed first so it wins when duplicated.
        if (!out.has(ticker)) out.set(ticker, price);
      }
    })
  );

  return out;
}

export type PriceSyncFields = {
  currentPrice: number;
  return5d: number | null;
  returnStopLoss: number | null;
};

/** Recompute Momentum pick returns from a fresh collected/live price. */
export function applyPriceToPickFields(
  pick: {
    direction: MomentumDirection | string | null | undefined;
    weekOpen: number | null | undefined;
    return5d?: number | null;
    returnStopLoss?: number | null;
  },
  price: number
): PriceSyncFields {
  const computed5d = return5d(pick.weekOpen, price, pick.direction);
  const prior5 = pick.return5d ?? null;
  const priorStop = pick.returnStopLoss ?? null;
  const hadOverride =
    priorStop != null && prior5 != null && Math.abs(priorStop - prior5) > 1e-9;
  return {
    currentPrice: price,
    return5d: computed5d,
    returnStopLoss: hadOverride ? priorStop : computed5d,
  };
}

/** Overlay collected prices onto mapped Momentum picks (display / client refresh). */
export function overlayCollectedPricesOnPicks(
  picks: MomentumCurrentPick[],
  prices: Map<string, number>
): MomentumCurrentPick[] {
  return picks.map((pick) => {
    const ticker = (pick.ticker ?? '').trim().toUpperCase();
    if (!ticker) return pick;
    const price = prices.get(ticker);
    if (price == null) return pick;
    const next = applyPriceToPickFields(
      {
        direction: pick.direction,
        weekOpen: pick.weekOpen,
        return5d: pick.return5d,
        returnStopLoss: pick.returnStopLoss,
      },
      price
    );
    return {
      ...pick,
      currentPrice: next.currentPrice,
      return5d: next.return5d,
      returnStopLoss: next.returnStopLoss,
    };
  });
}
