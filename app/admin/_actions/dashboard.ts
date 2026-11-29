'use server';

import { getAdminSupabase } from '@/lib/server/supabase-admin';
import { err, ok, withAdmin, type ActionResult } from './_shared';

/** Lightweight overview counts — no Auth Admin listUsers / health-log scans. */
export type DashboardStats = {
  totalUsers: number;
  admins: number;
  addedThisWeek: number;
  /** Distinct users with a heartbeat in the last 24h (real use). */
  usageDau: number;
  /** Distinct users with a heartbeat in the last 3 minutes. */
  activeNow: number;
};

export async function loadDashboardStatsAction(accessToken: string): Promise<ActionResult<DashboardStats>> {
  return withAdmin(accessToken, async () => {
    const admin = getAdminSupabase();

    const sinceWeek = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();
    const since24h = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();

    const [usersRes, newUsersRes, adminsRes, usageSessionsRes] = await Promise.all([
      admin.from('authorized_users').select('id', { count: 'exact', head: true }),
      admin.from('authorized_users').select('id', { count: 'exact', head: true }).gte('created_at', sinceWeek),
      admin.from('authorized_users').select('id', { count: 'exact', head: true }).eq('role', 'Admin'),
      admin
        .from('user_activity_sessions')
        .select('user_id, last_seen_at')
        .gte('last_seen_at', since24h)
        .limit(5000),
    ]);

    if (usersRes.error) return err('Failed to load user count.', 'db_error');

    const nowMs = Date.now();
    const ACTIVE_NOW_MS = 3 * 60 * 1000;
    const usageRows = usageSessionsRes.data ?? [];
    const usageDau = new Set(usageRows.map((s) => s.user_id)).size;
    const activeNow = new Set(
      usageRows
        .filter((s) => {
          const t = new Date(s.last_seen_at).getTime();
          return !Number.isNaN(t) && nowMs - t <= ACTIVE_NOW_MS;
        })
        .map((s) => s.user_id),
    ).size;

    return ok({
      totalUsers: usersRes.count ?? 0,
      admins: adminsRes.count ?? 0,
      addedThisWeek: newUsersRes.count ?? 0,
      usageDau,
      activeNow,
    });
  });
}
