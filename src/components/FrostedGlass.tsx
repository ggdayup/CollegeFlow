import type { ReactNode } from 'react';
import '../styles/modern-overlays.css';

interface FrostedGlassProps {
  children: ReactNode;
  isEntitled: boolean;
  blurAmount?: 'light' | 'heavy';
  upgradeMessage?: string;
  onUpgrade?: () => void;
}

export default function FrostedGlass({
  children,
  isEntitled,
  blurAmount = 'heavy',
  upgradeMessage,
  onUpgrade,
}: FrostedGlassProps) {
  if (isEntitled) return <>{children}</>;

  return (
    <div className="relative">
      <div className="cf-teaser-blur" data-blur={blurAmount}>
        <div
          className="cf-teaser pointer-events-none select-none"
          inert={true}
        >
          {children}
        </div>
      </div>

      {/* Upgrade CTA stays outside the masked & inert teaser container */}
      <div className="absolute inset-0 z-10 flex flex-col items-center justify-center p-4 pointer-events-none">
        <div className="pointer-events-auto flex flex-col items-center gap-2.5 rounded-2xl bg-white/95 px-6 py-4 shadow-lg ring-1 ring-slate-200/80 backdrop-blur-sm">
          <p className="text-sm font-semibold text-slate-800 text-center max-w-xs">
            {upgradeMessage || 'Upgrade to unlock'}
          </p>
          {onUpgrade && (
            <button
              type="button"
              onClick={onUpgrade}
              className="px-4 py-1.5 bg-indigo-600 text-white text-sm font-medium rounded-lg hover:bg-indigo-700 transition-colors cursor-pointer shadow-sm"
            >
              Upgrade
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
