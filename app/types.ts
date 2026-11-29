export type PageView = 'index' | 'readme' | 'ticker-analysis' | 'dashboard';

/**
 * After login: hub choice (disabled), then MWS Dashboard, Momentum Picks, or personal holdings.
 * Hub chooser is skipped via HUB_DISABLED in app/page.tsx.
 */
export type AppMode = 'hub' | 'mws' | 'portfolio' | 'my-holdings';

/** Momentum Picks pages (Admin SoT via momentum_* tables). */
export type PortfolioPage = 'dashboard' | 'current-week' | 'track-record';
