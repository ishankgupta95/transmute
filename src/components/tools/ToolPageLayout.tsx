import type { CSSProperties, ReactNode } from "react";
import Link from "next/link";
import type { FAQ } from "@/data/faqs";
import type { Tool } from "@/data/tools";
import { getToolBySlug, getToolsByCategory } from "@/data/tools";
import { getToolCopy } from "@/data/tool-copy";
import { getCategoryBySlug } from "@/data/categories";
import { getWorkspaceTool } from "@/data/workspace";
import { ToolSchema } from "@/components/seo/ToolSchema";
import { BreadcrumbSchema } from "@/components/seo/BreadcrumbSchema";
import { ToolUsedTracker } from "@/components/tools/ToolUsedTracker";
import { RequestReadout } from "@/components/tools/RequestReadout";
import { RecentOutputs } from "@/components/tools/RecentOutputs";
import { ScrollToCurrent } from "@/components/tools/ScrollToCurrent";
import { cn } from "@/lib/utils/cn";
import { SCROLL_CLASS, TOOL_SURFACE } from "@/components/workspace/shared";
import {
  DEFAULT_SURFACE_HEIGHTS,
  toolSurfaceHeights,
} from "@/data/tool-surface-heights";

interface ToolPageLayoutProps {
  tool: Tool;
  children: ReactNode;
  howToSteps: string[];
  faqs: FAQ[];
  aboutText?: string;
}

/**
 * Every horizontal band of the workspace shell. Backgrounds stay full-bleed;
 * the content inside lines up with the navbar, footer and every other page.
 */
const BAND = "mx-auto flex w-full max-w-[1440px]";

const MONO_LABEL =
  "font-mono text-[11px] leading-none font-medium tracking-[0.06em] text-text-muted";
/*
  The doc's spec panel is a 250px key/value column beside the h1 — one mono row
  per fact, key left, value right — not the four stacked tiles this used to
  draw across the full measure.
*/
const SPEC_ROW =
  "flex items-center justify-between gap-3 bg-bg-primary px-[13px] py-2.5 font-mono text-[12px] leading-none";
const SPEC_KEY = "flex-none text-text-muted";
const SPEC_VALUE = "min-w-0 truncate leading-[1.4] text-right text-neutral-300";
const H2 = "m-0 font-display text-xl leading-[1.2] font-medium text-text-primary";

/**
 * The Nocturne signature rule: a hairline that fades to transparent over
 * exactly 48px at each end. The doc draws one between the header and the
 * how-to grid, and one between the how-to grid and the sections below.
 */
const RULE =
  "h-px bg-[linear-gradient(to_right,transparent,var(--color-border)_48px,var(--color-border)_calc(100%-48px),transparent)]";

/** The doc's `220px 1fr` split: the h2 sits in its own left column. */
const DOC_SECTION = "grid gap-4 md:grid-cols-[220px_1fr] md:items-start md:gap-11";

export function ToolPageLayout({
  tool,
  children,
  howToSteps,
  faqs,
  aboutText,
}: ToolPageLayoutProps) {
  const ws = getWorkspaceTool(tool.slug);
  // The tool UI mounts client-side (ssr:false), so below lg the surface has no
  // height until it arrives and everything after it shifts down (live-site CLS
  // 0.397). Reserve each page's measured initial height up front; desktop
  // needs none — the band's flex chain sizes the region before the UI mounts.
  const surface = toolSurfaceHeights[tool.slug] ?? DEFAULT_SURFACE_HEIGHTS;
  const category = getCategoryBySlug(tool.category);
  const siblings = getToolsByCategory(tool.category);

  // `relatedTools` lives in the server-only copy module, not on `Tool` — see
  // the header of src/data/tool-copy.ts for why. This component is server-only
  // (every client mention of it is a comment), so reading it here is safe.
  const relatedTools = (getToolCopy(tool.slug)?.relatedTools ?? [])
    .map((slug) => getToolBySlug(slug))
    .filter((t): t is Tool => t !== undefined);

  const breadcrumbs = [
    { name: "Home", href: "/" },
    { name: category?.name ?? tool.category, href: `/${tool.category}` },
    { name: tool.name, href: `/${tool.slug}` },
  ];

  // Rendered twice: the lg sidebar rail, and the collapsed disclosure below it.
  const railLinks = siblings.map((t) => {
    const active = t.slug === tool.slug;
    return (
      <Link
        key={t.slug}
        href={`/${t.slug}`}
        aria-current={active ? "page" : undefined}
        className={cn(
          "flex w-full items-center gap-[9px] rounded-[7px] px-[9px] py-2 transition-colors duration-150",
          "focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-accent",
          active
            ? "bg-accent/14 text-accent-200"
            : "text-text-muted hover:bg-text-primary/5 hover:text-neutral-300",
        )}
      >
        <span
          className={cn(
            "h-[22px] w-0.5 flex-none rounded-[2px]",
            active ? "bg-accent" : "bg-transparent",
          )}
        />
        <span className="flex min-w-0 flex-col items-start gap-0.5">
          <span className="max-w-[170px] truncate font-body text-[13px] leading-[1.25] font-medium">
            {t.name}
          </span>
          <span className="font-mono text-[11px] leading-none">
            {getWorkspaceTool(t.slug)?.route}
          </span>
        </span>
      </Link>
    );
  });

  return (
    <main className="flex-1">
      <ToolUsedTracker slug={tool.slug} category={tool.category} />
      <ToolSchema
        toolName={tool.name}
        toolDescription={tool.description}
        toolSlug={tool.slug}
        howToSteps={howToSteps}
        faqs={faqs}
      />
      <BreadcrumbSchema items={breadcrumbs} />

      {/*
        ══ Workspace ═══════════════════════════════════════════
        Roughly viewport-tall: this IS the page, not a card on it. The site
        navbar above is the shell's top bar — the design doc drew one because
        its artboard framed the whole browser window.

        Each band paints its background edge to edge but caps its *content* at
        `max-w-[1440px]`, exactly as Navbar, Footer, the hubs and the homepage
        do — so the shell lines up with the navbar on wide screens instead of
        running past it.
      */}
      <div className="flex flex-col border-b border-border lg:min-h-[calc(100vh-58px)]">
        {/* A phone shows the same trail in the category row below. */}
        <div className="hidden border-b border-border bg-nocturne-chrome lg:block">
          <div className={cn(BAND, "items-center gap-4 px-4 py-2 md:px-11")}>
            <nav
              aria-label="Breadcrumb"
              className="flex min-w-0 items-center gap-[7px] font-mono text-[12px] leading-none whitespace-nowrap text-text-muted"
            >
              <Link
                href="/"
                className="hidden transition-colors duration-200 hover:text-accent-200 sm:inline"
              >
                HOME
              </Link>
              <span aria-hidden="true" className="hidden opacity-45 sm:inline">
                /
              </span>
              <Link
                href={`/${tool.category}`}
                className="flex-none transition-colors duration-200 hover:text-accent-200"
              >
                {(category?.shortName ?? tool.category).toUpperCase()}
              </Link>
              <span aria-hidden="true" className="opacity-45">
                /
              </span>
              <span className="truncate leading-[1.4] text-text-primary">{tool.name}</span>
            </nav>

          </div>
        </div>

        {/*
          Below lg the design's Tablet/Phone screens are canvas-first: no rail,
          just the bar and the tool. The rail collapses to a
          one-row disclosure rather than disappearing, so in-category
          navigation survives on touch.
        */}
        <details className="group border-b border-border bg-nocturne-rail lg:hidden">
          <summary className={cn(BAND, "cursor-pointer list-none items-center gap-2.5 px-4 py-2.5 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-accent")}>
            <span className="font-body text-sm leading-none text-neutral-300">
              {category?.shortName ?? tool.category} tools
            </span>
            <span className="font-mono text-[12px] leading-none text-text-muted">
              {siblings.length}
            </span>
            <span
              aria-hidden="true"
              className="ml-auto font-mono text-[12px] leading-none text-text-muted transition-transform duration-200 group-open:rotate-90 motion-reduce:transition-none"
            >
              ▸
            </span>
          </summary>
          <div className="mx-auto grid w-full max-w-[1440px] grid-cols-1 gap-px px-2 pb-3 sm:grid-cols-2">
            <Link
              href={`/${tool.category}`}
              className="px-[13px] py-2.5 font-body text-[13px] leading-none text-accent-300 sm:col-span-2"
            >
              See all with descriptions
            </Link>
            {railLinks}
          </div>
        </details>

        <div className={cn(BAND, "flex-1 flex-col lg:flex-row")}>
          {/* Sibling tools in this category. */}
          <nav
            aria-label={`Other ${category?.shortName ?? ""} tools`}
            /*
              The cap is load-bearing, not cosmetic. The rail's own content is
              1011px on a 22-tool category, and because it is a flex item in a
              row whose parent only carries a `min-height`, that number set the
              height of the whole shell — so the canvas band measured an
              identical 967px at 1440×900 and 1920×1080 and no preview inside
              it could track the viewport. Capping the rail at the band's own
              height (viewport − navbar − top bar) hands the row
              back to the canvas and lets the list scroll, which is what its
              `overflow-y-auto` was always meant to do.
            */
            className="hidden flex-none flex-col border-border bg-nocturne-rail lg:flex lg:max-h-[calc(100vh-94px)] lg:w-[214px] lg:border-r"
          >
            <div className="flex items-baseline justify-between px-3 pt-3.5 pb-2">
              <span className={MONO_LABEL}>TOOLS</span>
              <span className="font-mono text-[11px] leading-none text-text-muted">
                {siblings.length}
              </span>
            </div>
            <ScrollToCurrent
              className={cn("flex flex-1 flex-col gap-px overflow-y-auto px-2 pb-2.5", SCROLL_CLASS)}
            >
              {railLinks}
            </ScrollToCurrent>
            {/* The doc's RECENT OUTPUT section — real saved downloads,
                hidden until one exists. */}
            <RecentOutputs />
          </nav>

          <div className="flex min-w-0 flex-1 flex-col">
            <header className="flex flex-col gap-1.5 border-b border-border px-4 py-4 md:px-[26px]">
              <h1 className="m-0 font-display text-xl leading-[1.25] font-medium tracking-[-0.01em] text-text-primary md:text-2xl">
                {tool.h1}
              </h1>
              <p className="m-0 max-w-[760px] font-body text-sm leading-[1.5] text-neutral-400">
                {tool.subtitle}
              </p>
            </header>

            {/*
              The canvas — the real, working tool.

              No `overflow-hidden` here: it made this band the scroll port for
              `ToolAside`'s `lg:sticky`, so the control rail scrolled away with
              the page instead of pinning. The decoration below is clipped by
              its own wrapper instead, which is all the property was doing.

              No `justify-center` either: centring an intrinsically-sized
              surface is what left a viewport-tall band mostly empty. The
              surface stretches instead (see `TOOL_SURFACE`).
            */}
            {/* `padding:22px 26px` is the doc's canvas band on every branch —
                and it hands the stage back the 36px of vertical padding the
                previous `lg:py-10` was spending on empty dot-grid. */}
            <div className="relative flex min-h-0 flex-1 flex-col bg-nocturne-canvas px-4 py-6 md:px-[26px] lg:py-[22px]">
              <div className="pointer-events-none absolute inset-0 overflow-hidden">
                <div className="absolute inset-0 bg-[radial-gradient(circle_at_1px_1px,rgba(233,233,237,.055)_1px,transparent_0)] bg-[length:22px_22px] opacity-50" />
                {/* 2.2.2: 9s infinite. Decorative, so reduced motion simply
                    freezes it rather than removing the glow. */}
                <div className="absolute -top-[90px] left-[38%] h-[300px] w-[420px] animate-tm-glow rounded-full bg-[radial-gradient(circle,color-mix(in_srgb,var(--color-accent)_34%,transparent)_0%,transparent_70%)] blur-[110px] motion-reduce:animate-none" />
              </div>
              {/*
                Two columns — canvas + control rail — but only for tools that
                actually render a `ToolAside`. `:has()` keeps the single-column
                width for the ones still holding their controls inline, so the
                migration can land tool by tool.
              */}
              <section
                /*
                 * Marks the tool's OWN interactive surface, as distinct from the
                 * navbar, the FAQ accordion and the related-tools list — all of
                 * which render buttons inside <main>. The all-tools sweep asserts
                 * against this region so "the page has a button somewhere" can
                 * never stand in for "the tool actually mounted".
                 */
                data-tool-surface=""
                /*
                 * Named for assistive tech with the tool's short name; the
                 * visible title is the <h1> above. `sr-only` is
                 * `position:absolute`, so it is not a grid item.
                 */
                aria-labelledby="tool-surface-heading"
                style={
                  {
                    "--surface-min-sm": `${surface.sm}px`,
                    "--surface-min-md": `${surface.md}px`,
                  } as CSSProperties
                }
                className={cn(
                  TOOL_SURFACE,
                  "min-h-[var(--surface-min-sm)] md:min-h-[var(--surface-min-md)]",
                )}
              >
                <h2 id="tool-surface-heading" className="sr-only">
                  {tool.name}
                </h2>
                {children}
              </section>
            </div>
          </div>
        </div>

      </div>

      {/* ══ Below the fold — documentation ══════════════════════ */}
      <div className="mx-auto flex w-full max-w-[1040px] flex-col gap-14 px-4 pt-14 pb-12 md:px-10">
        {/* The steps on the left, the spec panel beside them at 250px. */}
        <div className="flex flex-col gap-8 md:flex-row md:items-start md:gap-14">
          <section className="min-w-0 flex-1">
            <h2 className={cn(H2, "mb-5")}>How it works</h2>
            <ol className="m-0 flex list-none flex-col gap-4 p-0">
              {howToSteps.map((step, i) => (
                <li key={i} className="flex items-baseline gap-3.5">
                  <span className="flex-none font-mono text-[13px] leading-none font-medium text-accent">
                    {i + 1}
                  </span>
                  <span className="max-w-[600px] font-body text-[15px] leading-[1.6] text-neutral-300">
                    {step}
                  </span>
                </li>
              ))}
            </ol>
          </section>

          <div className="flex w-full flex-col gap-2.5 md:w-[250px] md:flex-none">
            <div className="flex flex-col gap-px overflow-hidden rounded-[9px] border border-border bg-border">
              <div className={SPEC_ROW}>
                <span className={SPEC_KEY}>Engine</span>
                <span className={SPEC_VALUE}>{ws?.engine}</span>
              </div>
              <div className={SPEC_ROW}>
                <span className={SPEC_KEY}>Accepts</span>
                <span className={SPEC_VALUE}>{ws?.accept}</span>
              </div>
              <div className={SPEC_ROW}>
                <span className={SPEC_KEY}>Max size</span>
                {/*
                  Three states, matching DropZone's. "NONE" is an absolute
                  claim and is only printed for tools that can carry it — the
                  ones that never hold the whole input in the tab. A tool with
                  `practicalLimitNote` has a ceiling it does not enforce, so it
                  gets the word and the sentence under the panel; `SPEC_VALUE`
                  is `truncate` inside 250px, so the sentence cannot live in
                  the row itself.
                */}
                <span className={SPEC_VALUE}>
                  {tool.maxSizeMB
                    ? `${tool.maxSizeMB} MB`
                    : tool.practicalLimitNote
                      ? "Depends on memory"
                      : "None"}
                </span>
              </div>
              <div className={SPEC_ROW}>
                <span className={SPEC_KEY}>Upload</span>
                <span className={cn(SPEC_VALUE, "text-success")}>Never</span>
              </div>
            </div>
            {!tool.maxSizeMB && tool.practicalLimitNote && (
              <p className="m-0 font-body text-[12.5px] leading-[1.5] text-text-muted">
                {tool.practicalLimitNote}
              </p>
            )}
            <RequestReadout />
          </div>
        </div>

        {(aboutText || faqs.length > 0 || relatedTools.length > 0) && (
          <div aria-hidden="true" className={RULE} />
        )}

        {aboutText && (
          <section className={DOC_SECTION}>
            <h2 className={H2}>About {tool.name}</h2>
            <p className="m-0 max-w-[620px] font-body text-[15px] leading-[1.7] text-neutral-400">
              {aboutText}
            </p>
          </section>
        )}

        {faqs.length > 0 && (
          <section className={DOC_SECTION}>
            <h2 className={H2}>Questions</h2>
            <div className="flex flex-col">
              {faqs.map((faq, i) => (
                <details key={i} className="group border-b border-border">
                  <summary className="flex cursor-pointer list-none items-center justify-between gap-4 py-4 font-body text-[15px] leading-[1.4] font-medium text-text-primary transition-colors duration-200 hover:text-accent-200">
                    {faq.question}
                    <span
                      aria-hidden="true"
                      className="flex-none font-mono text-base leading-none text-text-muted transition-transform duration-200 group-open:rotate-45"
                    >
                      +
                    </span>
                  </summary>
                  <p className="m-0 max-w-[620px] pb-5 font-body text-sm leading-[1.65] text-neutral-400">
                    {faq.answer}
                  </p>
                </details>
              ))}
            </div>
          </section>
        )}

        {relatedTools.length > 0 && (
          <section className={DOC_SECTION}>
            <h2 className={H2}>Related</h2>
            {/*
              The doc's bordered cards, not underlined rows. The two-line
              description is extra-in-app and SEO-load-bearing, so the card is
              taller than the doc's one-line version — kept deliberately.
            */}
            <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2">
              {relatedTools.map((related) => (
                <Link
                  key={related.slug}
                  href={`/${related.slug}`}
                  className="flex items-center justify-between gap-3 rounded-[9px] border border-border px-[15px] py-3.5 transition-colors duration-200 hover:border-accent/40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                >
                  <span className="flex min-w-0 flex-1 flex-col gap-[3px]">
                    <span className="font-body text-[13.5px] leading-[1.3] text-neutral-300">
                      {related.name}
                    </span>
                    <span className="line-clamp-2 font-body text-[12.5px] leading-[1.45] text-text-muted">
                      {related.description}
                    </span>
                  </span>
                  <span className="flex-none font-mono text-[11px] leading-none whitespace-nowrap text-text-muted">
                    {getWorkspaceTool(related.slug)?.route}
                  </span>
                </Link>
              ))}
            </div>
          </section>
        )}
      </div>
    </main>
  );
}
