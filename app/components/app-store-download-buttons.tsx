import Image from 'next/image';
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

const BADGE = {
  apple: {
    src: '/badges/app-store-badge.svg',
    alt: 'Download on the App Store',
    /** Official badge art aspect ≈ 119.66 × 40 */
    aspect: 119.66407 / 40,
  },
  google: {
    src: '/badges/google-play-badge.svg',
    alt: 'Get it on Google Play',
    /** Official badge art aspect ≈ 180 × 53.333 */
    aspect: 180 / 53.333,
  },
} as const;

function StoreBadge({
  store,
  href,
  size,
}: {
  store: keyof typeof BADGE;
  href: string;
  size: StoreDownloadSize;
}) {
  const badge = BADGE[store];
  const height = size === 'compact' ? 32 : 44;
  const width = Math.round(height * badge.aspect);

  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className={cn(
        'inline-flex shrink-0 items-center transition-opacity duration-200 hover:opacity-90',
        'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 rounded-md',
      )}
      aria-label={badge.alt}
    >
      <Image
        src={badge.src}
        alt={badge.alt}
        width={width}
        height={height}
        className="h-auto w-auto object-contain"
        style={{ height, width: 'auto' }}
        unoptimized
        priority={size === 'default'}
      />
    </a>
  );
}

/**
 * Official App Store / Google Play download badges for the MWS user surface.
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
          'flex items-center justify-center',
          size === 'compact' ? 'gap-2' : 'gap-3',
          stacked ? 'w-full flex-col sm:w-auto sm:flex-row' : 'flex-row flex-wrap',
        )}
      >
        <StoreBadge store="apple" href={APP_STORE_URL} size={size} />
        <StoreBadge store="google" href={PLAY_STORE_URL} size={size} />
      </div>
    </div>
  );
}
