# UI/UX polish: loaders, responsive layout, visual refinement

## Intent
Make CortexAI feel finished on every screen size for the people it is shared with. Waiting must always be
visible (skeletons for page data, a clear indicator for AI answers) and must disappear on its own when the result
is in. No behaviour changes.

## Goals
- Skeleton loaders shaped like the content they stand in for: dashboard stat cards and lists, knowledge base cards,
  document table rows, conversation list, chat messages when opening a conversation, passage viewer, database
  table list and rows, settings form.
- AI answer waiting: pulsing three-dot indicator with stage text ("Searching your documents…" → "Writing
  answer…") plus skeleton text lines until the first token; a blinking caret while tokens stream. All removed on
  done, error or Stop.
- In-progress buttons (save, create, re-index, delete, sign in, upload): inline spinner + "…ing" label while busy.
- Responsive: below `lg` the sidebar becomes an off-canvas drawer behind a top bar with a menu button; on narrow
  screens chat history becomes a slide-in panel; the sources panel opens as a drawer from an answer's
  "n sources" link where it is not shown inline; tables scroll horizontally; page padding scales.
- Polish: Inter via `next/font`, consistent type scale and spacing, clear hover / active / focus-visible states,
  short fade/slide-in transitions, honouring `prefers-reduced-motion`.

## Non-goals / anti-goals
- No changes to API calls, data flow, routes or what any control does.
- No new npm dependencies. No dark mode.
- Never a loader that can outlive its request (every loader is derived from the same state that holds the data).

## Approaches
1. **Shared primitives + per-page skeletons (chosen):** a `Skeleton` primitive and a few composed skeletons in
   `components/ui.tsx`, a `Drawer` for mobile panels, CSS utilities in `globals.css`. Smallest diff, reuses the
   existing component file and Tailwind setup.
2. Next.js `loading.tsx` route files: only cover route transitions; these pages fetch on the client, so they
   would not cover most waits.
3. A UI library (shadcn/ui, Radix): a dependency and a restyle of everything; out of proportion.

## Decided
- Keep the current indigo/violet brand and slate palette.
- Verification: screenshots at phone (390), tablet (820) and desktop (1440) widths; tsc, lint, build.
- Deploying is a separate step the user approves.

## Left to the builder
Exact skeleton shapes, animation durations (150–300 ms), breakpoint details.
