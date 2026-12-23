"use client";

// ============================================================
// Page 2, shrunk to fit its own sheet.
//
// The Investment page is a fixed A4 sheet with `overflow:hidden`, and its
// height depends on things a human types: how many price rows, how many
// description lines in each, whether there is an Offer box, a signature, a
// bank block, and whether all three billing terms are compared. When the
// blocks add up to more than the sheet, the page does not paginate — it runs
// the last terms UNDER the absolutely-positioned footer and then clips them
// off the paper. Silently. A quotation reaches the client with "Customization
// — anything beyond this quotation carries extra charges" half printed.
//
// That is what happened to eight of the twelve proposals sent from the
// partner portal up to 23 December 2026, the worst of them losing two whole
// clauses. This app's page 2 is the older, denser layout and had far more
// room — but measured against the same twelve it was still 6.5px short on
// one of them, with nothing to say so.
//
// `lib/proposals/totals.ts` has always carried an arithmetic MODEL of the
// sheet's height, measured in a browser, to warn the founder in the editor
// before he sends a crowded one. The model is still there and still worth
// having, but it had drifted 170px out of date — page 2 gained the full
// letterhead on 26 November 2026 and nobody re-measured — and every proposal
// it mis-scored was clipped with no warning at all.
//
// So the document no longer trusts arithmetic for the thing that must not go
// wrong. It measures itself, in the browser that is about to print it, and
// scales down only as far as it has to. An estimate can be stale; a
// measurement taken a frame before printing cannot be.
//
// `zoom`, not `transform: scale()`, because zoom is a LAYOUT change: the
// blocks re-flow at the smaller size and the sheet keeps its proportions. A
// transform would scale a finished layout and leave the sheet's right margin
// growing as the factor fell.
//
// This is the same component the partner portal runs, and it is deliberately
// a copy rather than a shared package: the two apps already keep their own
// copies of the whole proposal template, and one of them diverging silently
// is what produced the bug. If this file changes, change both.
// ============================================================

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";

/**
 * How far the sheet may be shrunk before it is better to let it clip.
 *
 * At 0.80 the page's 11.2px terms print at 9px, which is small but entirely
 * readable, and the whole sheet shrinks together so nothing looks out of
 * proportion. Below that the page stops reading as the same document as page
 * 1, and the honest answer is that the proposal has too much on it — which is
 * what `isPricePageCrowded` tells the founder in the editor.
 */
const MIN_ZOOM = 0.8;

/**
 * Shrink steps, rather than a continuous factor.
 *
 * Two proposals with nearly the same content should print at the same size;
 * a continuous factor would give one 0.9412 and the other 0.9389 and make
 * them look subtly different side by side. Rounding DOWN to the step is what
 * keeps the margin — rounding to nearest could land a hair above what fits.
 */
const STEP = 0.01;

/** Measured height of the children, margins counted, at the current zoom. */
function contentHeight(el: HTMLElement): number {
  let total = 0;
  for (const child of Array.from(el.children)) {
    const cs = getComputedStyle(child);
    total +=
      child.getBoundingClientRect().height +
      (parseFloat(cs.marginTop) || 0) +
      (parseFloat(cs.marginBottom) || 0);
  }
  return total;
}

/**
 * Below this, the shrink is worth telling the founder about on screen.
 *
 * Not because the sheet is wrong — it fits, and it prints — but because at
 * this point page 2's type is visibly smaller than page 1's, and that is a
 * choice he should get to make by shortening a description rather than
 * discover in a client's inbox.
 */
const NOTICE_BELOW = 0.92;

export function FitSheet({ children }: { children: React.ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [zoom, setZoom] = useState(1);

  const fit = useCallback(() => {
    const el = ref.current;
    if (!el) return;

    // Always measure from 1. The element's own clientHeight is reported in
    // its LOCAL units, so measuring while a zoom is applied would compare a
    // shrunk content height against an inflated box and converge on nothing.
    el.style.zoom = "1";

    const avail = el.clientHeight;
    const natural = contentHeight(el);
    if (!avail || !natural || natural <= avail) {
      setZoom(1);
      return;
    }

    const exact = avail / natural;
    const stepped = Math.floor(exact / STEP) * STEP;
    const next = Math.max(MIN_ZOOM, stepped);
    el.style.zoom = String(next);
    setZoom(next);
  }, []);

  useLayoutEffect(() => {
    fit();
  }, [fit, children]);

  useEffect(() => {
    // Inter arrives after first paint, and it is wider than the fallback, so
    // a sheet measured before the webfont lands is measured against the wrong
    // document. This is the re-measure that actually decides most sheets.
    document.fonts?.ready.then(fit).catch(() => {});

    // Chrome runs this synchronously before it paginates, which covers both
    // the Download button and a plain Ctrl+P.
    window.addEventListener("beforeprint", fit);
    window.addEventListener("resize", fit);
    return () => {
      window.removeEventListener("beforeprint", fit);
      window.removeEventListener("resize", fit);
    };
  }, [fit]);

  return (
    <>
      {/* Screen only — ProposalPrintFrame hides .print-hide when printing, so
          this can never reach the PDF. It is the one honest reading of how
          full page 2 is, because it is taken from the sheet itself rather
          than estimated from the row count. */}
      {zoom < NOTICE_BELOW ? (
        <div className="p2fit-note print-hide">
          Page 2 was reduced to {Math.round(zoom * 100)}% to keep everything on one sheet. It prints
          in full. To print it full size, shorten a row description or drop a row.
        </div>
      ) : null}
      <div className="p2fit" ref={ref}>
        {children}
      </div>
    </>
  );
}
