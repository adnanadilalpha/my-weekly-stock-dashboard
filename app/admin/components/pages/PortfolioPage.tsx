'use client';

import MomentumCurrentWeekEditor from './MomentumCurrentWeekEditor';

type Props = { dataActive?: boolean };

/** Admin Momentum Picks — Current Week editor (momentum_* tables). */
export default function PortfolioPage({ dataActive = true }: Props) {
  return (
    <div className="mx-auto flex w-full min-w-0 max-w-none flex-col gap-5 sm:gap-6">
      <MomentumCurrentWeekEditor dataActive={dataActive} />
    </div>
  );
}
