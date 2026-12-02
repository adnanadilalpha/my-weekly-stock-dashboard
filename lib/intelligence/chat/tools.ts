/**
 * Chat visual tools — model calls these; the web UI renders native chart/quadrant cards.
 */

import { suggestTickerCorrection } from '@/lib/intelligence/chat/ticker-resolve';

export type ChatPriceChartWidget = {
  type: 'price_chart';
  ticker: string;
  interval: 'daily' | 'weekly';
};

export type ChatQuadrantWidget = {
  type: 'quadrant';
  tickers: string[];
  title?: string;
};

export type ChatWidget = ChatPriceChartWidget | ChatQuadrantWidget;

export type ChatToolName = 'show_price_chart' | 'show_quadrant';

const MAX_QUADRANT_TICKERS = 24;

function normTicker(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const t = raw.trim().toUpperCase().replace(/\s+/g, '');
  if (!t || t.length > 12) return null;
  if (!/^[A-Z][A-Z0-9.\-]*$/.test(t)) return null;
  // Match Ask text: APPL → AAPL, apple → AAPL, etc. (widgets previously kept the typo).
  return suggestTickerCorrection(t) ?? t;
}

function uniqTickers(raw: unknown, max: number): string[] {
  const list = Array.isArray(raw) ? raw : typeof raw === 'string' ? raw.split(/[\s,]+/) : [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of list) {
    const t = normTicker(item);
    if (!t || seen.has(t)) continue;
    seen.add(t);
    out.push(t);
    if (out.length >= max) break;
  }
  return out;
}

/** OpenAI / Modal tool schema. */
export const OPENAI_CHAT_TOOLS = [
  {
    type: 'function' as const,
    function: {
      name: 'show_price_chart',
      description:
        'Render an interactive MWS price chart with EMAs inside the chat for one ticker. Use when the user asks to see a chart, price action, or how the EMA framework looks on a name.',
      parameters: {
        type: 'object',
        properties: {
          ticker: {
            type: 'string',
            description: 'Ticker symbol, e.g. SLV, AAPL, XLE',
          },
          interval: {
            type: 'string',
            enum: ['daily', 'weekly'],
            description: 'Daily (9/21 EMA) or weekly (9/30 EMA). Default daily.',
          },
        },
        required: ['ticker'],
      },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'show_quadrant',
      description:
        'Render an interactive Quadrant Analysis scatter (21-day vs 30-week EMA) for a set of tickers inside the chat. Use for quadrant / relative-strength / multi-ticker screener requests.',
      parameters: {
        type: 'object',
        properties: {
          tickers: {
            type: 'array',
            items: { type: 'string' },
            description: '1–24 tickers to plot, e.g. ["SLV","AAPL","MSFT","XLE"]',
          },
          title: {
            type: 'string',
            description: 'Optional short chart title',
          },
        },
        required: ['tickers'],
      },
    },
  },
];

/** Gemini functionDeclarations. */
export const GEMINI_FUNCTION_DECLARATIONS = [
  {
    name: 'show_price_chart',
    description:
      'Render an interactive MWS price chart with EMAs inside the chat for one ticker. Use when the user asks to see a chart, price action, or how the EMA framework looks on a name.',
    parameters: {
      type: 'OBJECT',
      properties: {
        ticker: {
          type: 'STRING',
          description: 'Ticker symbol, e.g. SLV, AAPL, XLE',
        },
        interval: {
          type: 'STRING',
          enum: ['daily', 'weekly'],
          description: 'Daily (9/21 EMA) or weekly (9/30 EMA). Default daily.',
        },
      },
      required: ['ticker'],
    },
  },
  {
    name: 'show_quadrant',
    description:
      'Render an interactive Quadrant Analysis scatter (21-day vs 30-week EMA) for a set of tickers inside the chat. Use for quadrant / relative-strength / multi-ticker screener requests.',
    parameters: {
      type: 'OBJECT',
      properties: {
        tickers: {
          type: 'ARRAY',
          items: { type: 'STRING' },
          description: '1–24 tickers to plot',
        },
        title: {
          type: 'STRING',
          description: 'Optional short chart title',
        },
      },
      required: ['tickers'],
    },
  },
];

export type ToolExecution = {
  name: ChatToolName;
  ok: boolean;
  widget?: ChatWidget;
  /** Compact JSON for the model. */
  result: Record<string, unknown>;
};

export function executeChatTool(
  name: string,
  args: Record<string, unknown>,
): ToolExecution {
  if (name === 'show_price_chart') {
    const ticker = normTicker(args.ticker);
    const interval = args.interval === 'weekly' ? 'weekly' : 'daily';
    if (!ticker) {
      return {
        name: 'show_price_chart',
        ok: false,
        result: { ok: false, error: 'Invalid ticker' },
      };
    }
    const widget: ChatPriceChartWidget = { type: 'price_chart', ticker, interval };
    return {
      name: 'show_price_chart',
      ok: true,
      widget,
      result: {
        ok: true,
        rendered: true,
        ticker,
        interval,
        note:
          interval === 'weekly'
            ? 'Weekly chart with 9-week & 30-week EMAs will appear in chat. Explain using Weekly MWS fields.'
            : 'Daily chart with 9-day & 21-day EMAs will appear in chat. Explain using Daily MWS fields.',
      },
    };
  }

  if (name === 'show_quadrant') {
    const tickers = uniqTickers(args.tickers, MAX_QUADRANT_TICKERS);
    if (tickers.length === 0) {
      return {
        name: 'show_quadrant',
        ok: false,
        result: { ok: false, error: 'Provide at least one valid ticker' },
      };
    }
    const title =
      typeof args.title === 'string' && args.title.trim()
        ? args.title.trim().slice(0, 80)
        : undefined;
    const widget: ChatQuadrantWidget = { type: 'quadrant', tickers, title };
    return {
      name: 'show_quadrant',
      ok: true,
      widget,
      result: {
        ok: true,
        rendered: true,
        tickers,
        title: title ?? null,
        note: 'Quadrant scatter (X = % vs 21-day EMA, Y = % vs 30-week EMA) will appear in chat. Explain each ticker’s quadrant using MWS DATA.',
      },
    };
  }

  return {
    name: name as ChatToolName,
    ok: false,
    result: { ok: false, error: `Unknown tool: ${name}` },
  };
}

export function collectWidgets(executions: ToolExecution[]): ChatWidget[] {
  const out: ChatWidget[] = [];
  const seen = new Set<string>();
  for (const ex of executions) {
    if (!ex.widget) continue;
    const key =
      ex.widget.type === 'price_chart'
        ? `price:${ex.widget.ticker}:${ex.widget.interval}`
        : `quad:${ex.widget.tickers.join(',')}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(ex.widget);
  }
  return out;
}

const VISUAL_ALIASES: Record<string, string> = {
  silver: 'SLV',
  gold: 'GLD',
  apple: 'AAPL',
  appl: 'AAPL',
  aaple: 'AAPL',
  microsoft: 'MSFT',
  amazon: 'AMZN',
  nvidia: 'NVDA',
  nvd: 'NVDA',
  tesla: 'TSLA',
  meta: 'META',
  google: 'GOOGL',
};

/** Clause after of/for that is a pronoun → reuse prior chat focus. */
function isPronounClause(clause: string): boolean {
  return /^\s*(it|its|this|that|them|same)\b/i.test(clause.trim());
}

/** "my watchlist" / "your tickers" / favorites — resolve from hub prefs, not English tokens. */
function isWatchlistClause(clause: string): boolean {
  const c = clause.trim();
  if (!c) return false;
  return (
    /\b(?:my|our|the)?\s*(?:watch\s*-?\s*list|watchlist|favorites?|favourites?|pulse\s+favorites?)\b/i.test(
      c,
    ) ||
    /\b(?:my|our|your)\s+tickers?\b/i.test(c) ||
    /^(?:watch\s*-?\s*list|watchlist|favorites?|favourites?)$/i.test(c)
  );
}

/** English joiners / visual-ask words that look like tickers after fuzzy correction. */
const CLAUSE_SKIPWORDS = new Set([
  'and',
  'or',
  'vs',
  'versus',
  'with',
  'using',
  'plus',
  'also',
  'then',
  'the',
  'a',
  'an',
  'of',
  'for',
  'to',
  'on',
  'in',
  'into',
  'onto',
  'me',
  'my',
  'our',
  'your',
  'both',
  'all',
  'two',
  'three',
  'stock',
  'stocks',
  'ticker',
  'tickers',
  'name',
  'names',
  'show',
  'plot',
  'display',
  'render',
  'create',
  'build',
  'make',
  'compare',
  'comparison',
  'quadrant',
  'analysis',
  'chart',
  'price',
  'please',
  'thanks',
  'thank',
  'explain',
  'tell',
  'describe',
  'where',
  'what',
  'how',
  'about',
  'add',
  'put',
  'include',
  'watchlist',
  'favorites',
  'favourites',
]);

/**
 * Parse tickers only from an explicit of/for clause — never scan the whole sentence.
 * Stops before trailing English ("and explain…", "please", "now").
 * Keep "AAPL and MSFT" intact — only cut on "and <verb…>", not ticker-joining "and".
 */
function tickersFromOfForClause(clause: string): string[] {
  const head = clause
    .split(
      /\b(?:and\s+(?:explain|tell|describe|narrate|summarize|show|say)|please|thanks|thank you)\b/i,
    )[0]
    .replace(/\bnow\b/gi, ' ')
    .trim();
  if (!head || isPronounClause(head) || isWatchlistClause(head)) return [];

  const found: string[] = [];
  for (const m of head.matchAll(/\$([A-Za-z][A-Za-z0-9.\-]{0,11})/g)) {
    found.push(m[1]);
  }
  for (const m of head.matchAll(/\b([A-Za-z][A-Za-z0-9.\-]{0,11})\b/g)) {
    const raw = m[1];
    if (CLAUSE_SKIPWORDS.has(raw.toLowerCase())) continue;
    const alias = VISUAL_ALIASES[raw.toLowerCase()];
    found.push(alias ?? raw);
  }
  return uniqTickers(found, MAX_QUADRANT_TICKERS);
}

type VisualAsk =
  | { kind: 'quadrant'; clause: string }
  | { kind: 'chart'; clause: string; weekly: boolean }
  | null;

function mentionsQuadrant(question: string): boolean {
  return /\bquadrant(?:\s+analysis)?\b/i.test(question);
}

/** Pull ticker-like tokens from any free-text span (multi-ticker safe). */
function tickersFromText(span: string): string[] {
  return tickersFromOfForClause(span);
}

/**
 * Explicit visual asks — of/for/with, or tickers right after "quadrant",
 * or "AAPL MSFT quadrant".
 */
function parseVisualAsk(question: string): VisualAsk {
  const q = question.trim();
  if (!q) return null;

  const quad =
    q.match(
      /\b(?:show|plot|display|render|create|build|make)\b[\s\S]{0,80}?\bquadrant(?:\s+analysis)?\b[\s\S]{0,40}?\b(?:of|for|with|using)\s+(.+)$/i,
    ) ||
    q.match(/\bquadrant(?:\s+analysis)?\b\s+(?:of|for|with|using)\s+(.+)$/i) ||
    // "show/build quadrant AAPL MSFT" (no of/for)
    q.match(
      /\b(?:show|plot|display|render|create|build|make)\b[\s\S]{0,40}?\bquadrant(?:\s+analysis)?\b\s+(.+)$/i,
    );
  if (quad?.[1] && !/^(?:the|a|an|this|that)\s*$/i.test(quad[1].trim())) {
    return { kind: 'quadrant', clause: quad[1] };
  }

  // "AAPL and MSFT quadrant" — not "put/add MSFT on the quadrant" (those are follow-ups)
  const trailing = q.match(/^(.+?)\bquadrant(?:\s+analysis)?\b\s*$/i);
  if (
    trailing?.[1] &&
    !/^(?:the|a|an|this|that)\s*$/i.test(trailing[1].trim()) &&
    !/^\s*(?:add|put|include|plot|where|compare)\b/i.test(trailing[1])
  ) {
    return { kind: 'quadrant', clause: trailing[1] };
  }

  const chart =
    q.match(
      /\b(?:show|plot|display|render|create|build|make)\b[\s\S]{0,80}?\b(?:price\s*)?chart\b[\s\S]{0,40}?\b(?:of|for|with)\s+(.+)$/i,
    ) || q.match(/\b(?:price\s*)?chart\b\s+(?:of|for|with)\s+(.+)$/i);
  if (chart?.[1]) {
    return { kind: 'chart', clause: chart[1], weekly: /\bweekly\b/i.test(q) };
  }
  return null;
}

/**
 * Follow-ups that should refresh/extend a quadrant card instead of text-only:
 * "where is MSFT", "add NVDA", "what about MSFT", "compare with MSFT", "vs MSFT".
 */
function parseQuadrantFollowUp(question: string): string[] {
  const q = question.trim();
  if (!q || parseVisualAsk(q)) return [];

  const where = q.match(/\bwhere\s+(?:is|are)\s+(.+)$/i);
  if (where?.[1]) return tickersFromText(where[1]);

  const addOnQuad = q.match(
    /\b(?:add|put|include|plot|compare)\b[\s\S]{0,80}?\b(?:on|to|in|onto|with|vs|versus)?\s*(?:the\s+)?quadrant\b/i,
  );
  if (addOnQuad) {
    return tickersFromText(q);
  }

  const addTickers = q.match(/^\s*(?:add|put|include)\s+(.+)$/i);
  if (addTickers?.[1] && !/\bholdings?\b/i.test(addTickers[1])) {
    return tickersFromText(addTickers[1]);
  }

  // "what about MSFT", "how about MSFT", "and MSFT", "also MSFT", "vs MSFT", "compare MSFT"
  const soft = q.match(
    /^(?:what\s+about|how\s+about|and|also|plus|vs\.?|versus|compare(?:\s+(?:to|with|vs\.?|versus))?)\s+(.+)$/i,
  );
  if (soft?.[1]) return tickersFromText(soft[1]);

  return [];
}

export function questionWantsVisual(question: string): boolean {
  if (parseVisualAsk(question) != null) return true;
  if (parseQuadrantFollowUp(question).length > 0) return true;
  // Multi-ticker + "quadrant" anywhere (e.g. "compare AAPL and MSFT on quadrant")
  if (mentionsQuadrant(question) && tickersFromText(question).length >= 1) return true;
  return false;
}

export function hasTickerPronoun(question: string): boolean {
  const ask = parseVisualAsk(question);
  return Boolean(ask && isPronounClause(ask.clause));
}

/**
 * Attach chart/quadrant widgets for visual asks, watchlist, multi-ticker phrasing,
 * and follow-ups like "where is MSFT" / "what about NVDA".
 */
export function inferWidgetsFromQuestion(
  question: string,
  fallbackTickers: string[] = [],
  watchlistTickers: string[] = [],
): ChatWidget[] {
  const ask = parseVisualAsk(question);
  if (ask) {
    let tickers: string[] = [];
    if (ask.kind === 'quadrant' && isWatchlistClause(ask.clause)) {
      tickers = uniqTickers(watchlistTickers, MAX_QUADRANT_TICKERS);
    } else {
      tickers = tickersFromOfForClause(ask.clause);
      if (tickers.length === 0 && isPronounClause(ask.clause)) {
        tickers = uniqTickers(fallbackTickers, MAX_QUADRANT_TICKERS);
      }
      // "build a quadrant with AAPL and MSFT" — also scan full question if clause was thin
      if (ask.kind === 'quadrant' && tickers.length < 2) {
        const fromFull = tickersFromText(question);
        if (fromFull.length > tickers.length) tickers = fromFull;
      }
    }
    if (tickers.length === 0) return [];
    if (ask.kind === 'quadrant') {
      return [{ type: 'quadrant', tickers }];
    }
    return [
      { type: 'price_chart', ticker: tickers[0], interval: ask.weekly ? 'weekly' : 'daily' },
    ];
  }

  const follow = parseQuadrantFollowUp(question);
  if (follow.length > 0) {
    const merged = uniqTickers([...fallbackTickers, ...follow], MAX_QUADRANT_TICKERS);
    if (merged.length === 0) return [];
    return [{ type: 'quadrant', tickers: merged }];
  }

  // Fallback: any quadrant mention with named tickers (compare / plot / show both)
  if (mentionsQuadrant(question)) {
    const named = tickersFromText(question);
    if (named.length >= 2) {
      return [{ type: 'quadrant', tickers: uniqTickers(named, MAX_QUADRANT_TICKERS) }];
    }
    if (named.length === 1) {
      const merged = uniqTickers([...fallbackTickers, ...named], MAX_QUADRANT_TICKERS);
      return [{ type: 'quadrant', tickers: merged }];
    }
    if (isWatchlistClause(question) && watchlistTickers.length > 0) {
      return [
        {
          type: 'quadrant',
          tickers: uniqTickers(watchlistTickers, MAX_QUADRANT_TICKERS),
        },
      ];
    }
  }

  return [];
}

export function mergeWidgets(primary: ChatWidget[], fallback: ChatWidget[]): ChatWidget[] {
  if (primary.length > 0) return primary;
  return fallback;
}
