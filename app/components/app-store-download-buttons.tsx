import { cn } from './ui/utils';

export const APP_STORE_URL =
  'https://apps.apple.com/at/app/mws-mobile/id6820456856?l=en-GB';
export const PLAY_STORE_URL =
  'https://play.google.com/store/apps/details?id=com.app.myweeklystock&hl=en';

type StoreDownloadSize = 'default' | 'compact';

export interface AppStoreDownloadButtonsProps {
  className?: string;
  /** Visual density — `compact` fits the logged-in header. */
  size?: StoreDownloadSize;
  /** Optional label above the buttons. */
  label?: string;
  /** Stack vertically on narrow layouts. */
  stacked?: boolean;
}

function AppleIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden className={className} fill="currentColor">
      <path d="M18.71 19.5c-.83 1.24-1.71 2.45-3.05 2.47-1.34.03-1.77-.79-3.29-.79-1.53 0-2 .77-3.27.82-1.31.05-2.3-1.32-3.14-2.53C4.25 17 2.94 12.45 4.7 9.39c.87-1.52 2.43-2.48 4.12-2.51 1.28-.02 2.5.87 3.29.87.78 0 2.26-1.07 3.81-.91.65.03 2.47.26 3.64 1.98-.09.06-2.17 1.28-2.15 3.81.03 3.02 2.65 4.03 2.68 4.04-.03.07-.42 1.44-1.38 2.83M13 3.5c.73-.83 1.94-1.46 2.94-1.5.13 1.17-.34 2.35-1.04 3.19-.69.85-1.83 1.51-2.95 1.42-.15-1.15.41-2.35 1.05-3.11z" />
    </svg>
  );
}

function PlayStoreIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden className={className}>
      <path
        fill="#EA4335"
        d="M3.6 2.3c-.3.2-.6.6-.6 1.1v17.2c0 .5.3.9.6 1.1l.1.1 9.6-9.6v-.2L3.7 2.2l-.1.1z"
      />
      <path
        fill="#FBBC04"
        d="m13.7 12.6 2.4-2.4-2.4-2.5-2.5 2.5 2.5 2.4z"
      />
      <path
        fill="#4285F4"
        d="m13.7 12.6-2.5-2.4L3.6 20.7c.2.2.5.3.8.3.3 0 .6-.1.9-.3l8.4-4.8v-3.3z"
      />
      <path
        fill="#34A853"
        d="M13.7 7.7 5.3 2.9c-.3-.2-.6-.3-.9-.3-.3 0-.6.1-.8.3l7.6 7.6 2.5-2.8z"
      />
      <path
        fill="#fff"
        fillOpacity="0.12"
        d="M13.7 12.6 3.6 2.3c-.1.1-.2.2-.2.4v.1l9.6 9.6.7-.8z"
      />
    </svg>
  );
}

function StoreLink({
  href,
  store,
  size,
}: {
  href: string;
  store: 'apple' | 'google';
  size: StoreDownloadSize;
}) {
  const compact = size === 'compact';
  const isApple = store === 'apple';

  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className={cn(
        'group relative inline-flex items-center overflow-hidden rounded-xl border transition-all duration-200',
        'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2',
        isApple
          ? 'border-neutral-800 bg-neutral-950 text-white hover:bg-neutral-800 hover:shadow-md'
          : 'border-neutral-200 bg-white text-neutral-900 shadow-sm hover:border-neutral-300 hover:shadow-md',
        compact ? 'h-9 gap-2 px-2.5' : 'h-12 gap-3 px-3.5 sm:h-14 sm:px-4',
      )}
    >
      <span
        className={cn(
          'flex shrink-0 items-center justify-center rounded-lg',
          compact ? 'size-6' : 'size-8 bg-black/20',
          !isApple && !compact && 'bg-neutral-100',
        )}
      >
        {isApple ? (
          <AppleIcon className={compact ? 'size-4' : 'size-5'} />
        ) : (
          <PlayStoreIcon className={compact ? 'size-4' : 'size-5'} />
        )}
      </span>
      <span className="flex min-w-0 flex-col items-start leading-none">
        <span
          className={cn(
            'font-medium tracking-wide opacity-70',
            compact ? 'text-[8px]' : 'text-[9px] sm:text-[10px]',
            isApple ? 'text-white/70' : 'text-neutral-500',
          )}
        >
          {isApple ? 'Download on the' : 'Get it on'}
        </span>
        <span
          className={cn(
            'font-semibold tracking-tight',
            compact ? 'text-[11px]' : 'text-sm sm:text-[15px]',
          )}
        >
          {isApple ? 'App Store' : 'Google Play'}
        </span>
      </span>
      <span
        aria-hidden
        className={cn(
          'pointer-events-none absolute inset-0 opacity-0 transition-opacity duration-200 group-hover:opacity-100',
          isApple
            ? 'bg-linear-to-r from-transparent via-white/5 to-transparent'
            : 'bg-linear-to-r from-transparent via-emerald-50/60 to-transparent',
        )}
      />
    </a>
  );
}

/**
 * Creative App Store / Google Play download buttons for the MWS user surface.
 */
export function AppStoreDownloadButtons({
  className,
  size = 'default',
  label,
  stacked = false,
}: AppStoreDownloadButtonsProps) {
  return (
    <div className={cn('flex flex-col items-center gap-2', className)}>
      {label ? (
        <p
          className={cn(
            'font-medium text-muted-foreground',
            size === 'compact' ? 'text-[10px]' : 'text-xs sm:text-sm',
          )}
        >
          {label}
        </p>
      ) : null}
      <div
        className={cn(
          'flex items-center justify-center gap-2.5',
          stacked ? 'w-full flex-col sm:w-auto sm:flex-row' : 'flex-row flex-wrap',
        )}
      >
        <StoreLink href={APP_STORE_URL} store="apple" size={size} />
        <StoreLink href={PLAY_STORE_URL} store="google" size={size} />
      </div>
    </div>
  );
}
