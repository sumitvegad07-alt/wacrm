'use client';

import { ExternalLink } from 'lucide-react';
import { linkDisplayLabel, normalizeLinkValue } from '@/lib/custom-fields/link';

/**
 * How an `link` (External Link) custom field reads on a detail page.
 *
 * Every detail page renders its custom fields itself, so this is the one place
 * that decides what a link looks like — otherwise "Brochure" would be a live
 * link on the product page and a line of dead text on the lead page.
 *
 * The visible text is the shortened address so a long tracking URL cannot
 * stretch a detail card; the full address is what opens, and sits in the
 * tooltip. A value that cannot safely be opened (a `javascript:` paste, a typo)
 * is shown as plain text rather than as a link that goes nowhere.
 */
export function CustomFieldLink({ value }: { value: string | null | undefined }) {
  const href = normalizeLinkValue(value);
  if (!href) return <span className="text-foreground">{value || '—'}</span>;

  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      title={href}
      className="inline-flex items-center gap-1 font-medium text-primary hover:underline break-all"
    >
      <ExternalLink className="size-3.5 shrink-0" />
      {linkDisplayLabel(value)}
    </a>
  );
}
