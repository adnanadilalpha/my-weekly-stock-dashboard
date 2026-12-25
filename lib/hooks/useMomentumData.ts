'use client';

import { useCallback, useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase-client';
import {
  lookupCollectedPrices,
  overlayCollectedPricesOnPicks,
} from '@/lib/momentum/collected-prices';
import {
  assembleCurrentWeek,
  mapDbKpis,
  mapDbTrack,
  type DbCurrentHeader,
  type DbCurrentPick,
  type DbMomentumKpis,
  type DbTrackWeek,
} from '@/lib/momentum/db-map';
import type { MomentumCurrentWeek, MomentumKpis, MomentumTrackWeek } from '@/lib/momentum/types';

const TRACK_SELECT =
  'id,year,week,week_start,pick1_ticker,pick1_direction,pick1_return_5d,pick1_return_stop_loss,pick2_ticker,pick2_direction,pick2_return_5d,pick2_return_stop_loss,pick3_ticker,pick3_direction,pick3_return_5d,pick3_return_stop_loss,weekly_avg_5d,weekly_avg_stop_loss,cumulative_5d,cumulative_stop_loss,closed_at';

const KPI_SELECT =
  'total_return,cagr,hit_rate,week_count,latest_year,latest_week,cagr_base_year,since_label';

const EMPTY_KPIS: MomentumKpis = {
  totalReturn: null,
  cagr: null,
  hitRate: null,
  weekCount: 0,
  latestYear: null,
  latestWeek: null,
  cagrBaseYear: null,
  sinceLabel: null,
};

export function useMomentumCurrentWeek() {
  const [week, setWeek] = useState<MomentumCurrentWeek | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const refetch = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [headerRes, picksRes] = await Promise.all([
        supabase.from('momentum_week_current').select('*').eq('id', 1).maybeSingle(),
        supabase
          .from('momentum_week_current_picks')
          .select('*')
          .eq('week_id', 1)
          .order('sort_order', { ascending: true }),
      ]);
      if (headerRes.error) throw new Error(headerRes.error.message);
      if (picksRes.error) throw new Error(picksRes.error.message);
      const assembled = assembleCurrentWeek(
        headerRes.data as DbCurrentHeader | null,
        (picksRes.data ?? []) as DbCurrentPick[]
      );
      if (!assembled) {
        setWeek(null);
        return;
      }
      // Current-week quotes are written onto the picks themselves. Overlay
      // collected prices only when a pick still has no Current Price.
      const missingPrice = assembled.picks.some(
        (p) => (p.ticker ?? '').trim() && p.currentPrice == null
      );
      if (!missingPrice) {
        setWeek(assembled);
        return;
      }
      const prices = await lookupCollectedPrices(
        supabase,
        assembled.picks.map((p) => p.ticker)
      );
      setWeek({
        ...assembled,
        picks: overlayCollectedPricesOnPicks(assembled.picks, prices),
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load current week.');
      setWeek(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refetch();
  }, [refetch]);

  return { week, loading, error, refetch };
}

export function useMomentumTrackRecord() {
  const [weeks, setWeeks] = useState<MomentumTrackWeek[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const refetch = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const { data, error: qErr } = await supabase
        .from('momentum_track_weeks')
        .select(TRACK_SELECT)
        .order('year', { ascending: false })
        .order('week', { ascending: false });
      if (qErr) throw new Error(qErr.message);
      setWeeks(((data ?? []) as unknown as DbTrackWeek[]).map(mapDbTrack));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load track record.');
      setWeeks([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refetch();
  }, [refetch]);

  return { weeks, loading, error, refetch };
}

/**
 * Headline KPIs come from the live `momentum_kpis` view (admin-tunable base year).
 * Preview weeks are a small newest-first slice — full history stays on the Track Record page.
 */
export function useMomentumKpis() {
  const [kpis, setKpis] = useState<MomentumKpis>(EMPTY_KPIS);
  const [weeks, setWeeks] = useState<MomentumTrackWeek[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const refetch = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [kpiRes, weeksRes] = await Promise.all([
        supabase.from('momentum_kpis').select(KPI_SELECT).limit(1).maybeSingle(),
        supabase
          .from('momentum_track_weeks')
          .select(TRACK_SELECT)
          .order('year', { ascending: false })
          .order('week', { ascending: false })
          .limit(5),
      ]);
      if (kpiRes.error) throw new Error(kpiRes.error.message);
      if (weeksRes.error) throw new Error(weeksRes.error.message);
      setKpis(mapDbKpis(kpiRes.data as DbMomentumKpis | null));
      setWeeks(((weeksRes.data ?? []) as unknown as DbTrackWeek[]).map(mapDbTrack));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load momentum KPIs.');
      setKpis(EMPTY_KPIS);
      setWeeks([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refetch();
  }, [refetch]);

  return { kpis, weeks, loading, error, refetch };
}
