'use server';

import { getAdminSupabase } from '@/lib/server/supabase-admin';
import { err, ok, withAdmin, type ActionResult } from './_shared';

export type DashboardStats = {
  totalUsers: number;
  admins: number;
  addedThisWeek: number;
  runsLast24h: number;
  successLast24h: number;
  /**
   * Auth last_sign_in_at only (login, not real use). Prefer usageDau / activeNow.
   */
  activeSignIn15m: number;
  activeSignIn24h: number;
  totalAuthAccounts: number;
  /** Distinct users with a heartbeat in the last 24h (real use). */
  usageDau: number;
  /** Distinct users with a heartbeat in the last 3 minutes. */
  activeNow: number;
};

const AUTH_LIST_PAGE_SIZE = 1000;
const AUTH_LIST_MAX_PAGES = 50;

async function authSignInActivity(admin: ReturnType<typeof getAdminSupabase>): Promise<{
  activeSignIn15m: number;
  activeSignIn24h: number;
  totalAuthAccounts: number;
}> {
  const now = Date.now();
  const since15 = now - 15 * 60 * 1000;
  const since24 = now - 24 * 60 * 60 * 1000;
  let activeSignIn15m = 0;
  let activeSignIn24h = 0;
  let totalAuthAccounts = 0;
  try {
    for (let page = 1; page <= AUTH_LIST_MAX_PAGES; page += 1) {
      const { data, error } = await admin.auth.admin.listUsers({ page, perPage: AUTH_LIST_PAGE_SIZE });
      if (error || !data?.users?.length) break;
      for (const u of data.users) {
        totalAuthAccounts += 1;
        const raw = u.last_sign_in_at;
        if (!raw) continue;
        const t = new Date(raw).getTime();
        if (Number.isNaN(t)) continue;
        if (t >= since15) activeSignIn15m += 1;
        if (t >= since24) activeSignIn24h += 1;
      }
      if (data.users.length < AUTH_LIST_PAGE_SIZE) break;
    }
  } catch {
    return { activeSignIn15m: 0, activeSignIn24h: 0, totalAuthAccounts: 0 };
  }
  return { activeSignIn15m, activeSignIn24h, totalAuthAccounts };
}

export async function loadDashboardStatsAction(accessToken: string): Promise<ActionResult<DashboardStats>> {
  return withAdmin(accessToken, async () => {
    const admin = getAdminSupabase();

    const sinceWeek = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();
    const since24h = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();

    const [usersRes, newUsersRes, adminsRes, runs24hRes, authAct, usageSessionsRes] = await Promise.all([
      admin.from('authorized_users').select('id', { count: 'exact', head: true }),
      admin.from('authorized_users').select('id', { count: 'exact', head: true }).gte('created_at', sinceWeek),
      admin.from('authorized_users').select('id', { count: 'exact', head: true }).eq('role', 'Admin'),
      admin.from('api_health_log').select('status').gte('run_at', since24h),
      authSignInActivity(admin),
      admin
        .from('user_activity_sessions')
        .select('user_id, last_seen_at')
        .gte('last_seen_at', since24h)
        .limit(5000),
    ]);

    if (usersRes.error) return err('Failed to load user count.', 'db_error');

    const runs24h = (runs24hRes.data ?? []) as { status: 'ok' | 'partial' | 'error' }[];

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

    const stats: DashboardStats = {
      totalUsers: usersRes.count ?? 0,
      admins: adminsRes.count ?? 0,
      addedThisWeek: newUsersRes.count ?? 0,
      runsLast24h: runs24h.length,
      successLast24h: runs24h.filter((r) => r.status === 'ok').length,
      activeSignIn15m: authAct.activeSignIn15m,
      activeSignIn24h: authAct.activeSignIn24h,
      totalAuthAccounts: authAct.totalAuthAccounts,
      usageDau,
      activeNow,
    };

    return ok(stats);
  });
}
