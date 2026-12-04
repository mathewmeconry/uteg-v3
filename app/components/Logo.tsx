import { cn } from '~/lib/utils';

/** The mark: two swinging rings. Same drawing as public/favicon.svg. */
export function Logo({ className }: { className?: string }) {
  return (
    <svg aria-hidden viewBox="0 0 32 32" className={cn('size-8 shrink-0', className)}>
      <rect width="32" height="32" rx="7" className="fill-ink" />
      {/* Straps from the top edge and a gap between the rings, so it reads as rings and not as a shaft. */}
      <path d="M9.5 0v13M22.5 0v13" strokeWidth="1.5" className="stroke-ink-muted/40" />
      <g fill="none" strokeWidth="2.5" strokeLinecap="round" className="stroke-brand">
        <path d="M9.5 12v3M22.5 12v3" />
        <circle cx="9.5" cy="20.5" r="5" />
        <circle cx="22.5" cy="20.5" r="5" />
      </g>
    </svg>
  );
}
