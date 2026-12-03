import Link from "next/link";
import { ArrowRight, Clock3 } from "lucide-react";

interface PlaceholderSectionProps {
  title: string;
  subtitle: string;
  phaseLabel: string;
  summary: string;
  highlights: readonly string[];
  actionHref?: string;
  actionLabel?: string;
}

export function PlaceholderSection({
  title,
  subtitle,
  phaseLabel,
  summary,
  highlights,
  actionHref,
  actionLabel,
}: PlaceholderSectionProps) {
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-[26px] font-extrabold tracking-tight text-ink-primary md:text-[34px]">
            {title}
          </h1>
          <p className="mt-1 text-sm text-ink-muted">{subtitle}</p>
        </div>
        <span className="inline-flex items-center gap-1.5 rounded-md bg-[#473b25] px-2.5 py-1 text-xs font-semibold text-status-gold">
          <Clock3 className="h-3.5 w-3.5" aria-hidden="true" />
          {phaseLabel}
        </span>
      </div>

      <section className="max-w-[880px] rounded-[15px] border border-border-line bg-bg-surface p-5 md:p-6">
        <p className="text-sm leading-relaxed text-ink-primary">{summary}</p>
        <ul className="mt-4 space-y-2 border-t border-border-line pt-4 text-sm text-ink-muted">
          {highlights.map((item) => (
            <li key={item} className="flex items-start gap-2">
              <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-accent-amber" />
              <span>{item}</span>
            </li>
          ))}
        </ul>

        {actionHref && actionLabel && (
          <div className="mt-5">
            <Link
              href={actionHref}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-[9px] bg-accent-amber px-4 text-sm font-bold text-accent-amber-ink shadow-[inset_0_1px_0_#ffcf81] transition-colors hover:bg-accent-amber-hover"
            >
              {actionLabel}
              <ArrowRight className="h-4 w-4" />
            </Link>
          </div>
        )}
      </section>
    </div>
  );
}
