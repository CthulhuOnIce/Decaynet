# The interface

How the site was laid out before the desktop-style overhaul, what was wrong with it, and how it works now.

## Before: an inventory

| Where | What was there |
| --- | --- |
| **Header**, every page | Map, Browse, Timeline, Tags, Changes, Maintenance, Sources · Tools ▾ (Tips, Workbench, Import, Admin) · search · Tip · + New · account |
| **Footer**, every page but the map | About, Data & API, tip, analytics choices, licence, source |
| **Map** (`/`) | One 250 px scrolling "Layers" sidebar: find-in-year search, kinds of shape, district types, ghosts, events, 3D, streets, base layer, tag filter, colouring and its legend, the events around the year. A place's panel docked at the right and shrank the map. The year slider along the bottom. |
| **Workbench** (`/workbench`) | A page with a second map of its own and a 330 px sidebar with four tabs: Base map (open → align → cut out → save), Trace, Import, Vitro. Selecting and bulk edits were in the same sidebar. Chips on the map for Select, Shapes, Scan and View. |
| **Pages** | Articles and their edit / facts / history pages; browse, timeline, tags, changes, maintenance, sources, search; new page, add media, import, export, tips; ten administration tabs |

What was wrong:

- **Two sidebars that scroll.** The switch you want is usually off-screen, and the ones you don't want are in the way. On a phone the sidebar covered most of the map.
- **Leaving the map to read anything.** Opening an article lost the map, and going back reloaded it.
- **A second map for editing.** The workbench had its own view, year, base layer and filters, set again each time.
- **Everything at one level.** Seven links, a tools menu, two search boxes and two buttons in the header, with editing tools beside reading pages.

## Now

One map, a menu bar over it, and windows on it.

```
┌ Decaynet  View  Explore  Contribute  Workbench  Admin  Window  Help      [ find… ] Share  ◐ ┐
│ ┌ Shapes ───── – ✕ ┐                                   ┌ Hotel Gary ──── – □ ✕ ┐            │
│ │ ☑ Buildings      │                                   │ As of 1955            │            │
│ │ ☑ Streets        │              the map              │ …                     │            │
│ └──────────────────┘                                   └───────────────────────┘            │
│ ┌──┐                                                                                        │
│ │✋│ ← tools                                                                                 │
│ │▭ │   ┌ 5 corners · Undo · Clear · Save as new… · Save to existing… ┐                      │
│ └──┘   └─────────────────────────────────────────────────────────────┘                      │
└ 1955 ◂ ▶ ▸ ─────────────────────────●───────────────────────────────────────────────────────┘
```

**The menu bar** is on every page. *Explore*, *Contribute* and *Admin* are lists of links and work the same everywhere. *View*, *Workbench* and *Window* are about the map; on another page, a Workbench item goes to the map and opens there.

**Windows** come in two sorts:

- **Map windows** belong to the map: Shapes, Base layer, Colours & legend, Events, the place you clicked, and the workbench's.
- **Page windows** show an ordinary page of the site (an article, Browse, Sources, New page…) without its menu bar. It is the page itself in a frame, so everything on it works as it does full screen, and "Open as a full page" goes to its permanent address. Links between articles stay in the window; a "show on the map" link moves the map underneath.

Which pages open in a window is decided in one place, `pageMode()` in `src/lib/desktop/windows.ts`. Signing in, printing, the bulk importer and administration are full pages. **Window › Open pages in windows** turns the whole thing off for people who prefer pages.

**The workbench is windows on the main map**, sharing its view, year, base layer and filters. Open only the ones for the step you're on: *Scans & sheets*, *Align*, *Cut out*, *Layer order*, *Save as new base layer*, *Save to a base layer*, and for shapes *Save as new page*, *Save to existing page*, *Export shapes*, *Selection*. They stay open between shapes, so tracing a street of storefronts is draw, name, save, draw. `/workbench` still works as an address, and opens the map with the right windows.

**The tool palette**, bottom left, decides what a click on the map does: look, select, box, lasso, draw an area, a line or a point, and pin while a scan is aligned by pins. Dragging the map works with all but box and lasso. A new tool is an entry in `TOOLS` in `src/lib/desktop/windows.ts` and its handling in the workbench. What you're in the middle of (corners drawn, things selected) shows in a small bar beside the palette with its next steps.

**On a phone** the menus fold into one button and a window is a sheet over the lower part of the map, above the year slider: one at a time, pulled up to fill the screen, closed by its ✕ or the phone's Back. Aligning a scan takes the whole screen, as before.

**Sharing.** The address always holds the whole map (year, view, base layer, filters, the place that's open), and **Share** copies it. Open windows aren't in it: they are how you had your screen arranged, not what you're showing.

**Experiments.** Administration › Records can open in a window from *Admin › Records in a window*. The page itself stays, as does every other page: windows are another way to open them, not a replacement.

## Where it is in the code

| | |
| --- | --- |
| `src/lib/desktop/windows.ts` | The windows and tools there are, which pages open as windows, sizes and placing (`npm run test:desktop`) |
| `src/lib/desktop/desk.svelte.ts` | The window manager: what's open, where, on top, and kept for next time |
| `src/lib/desktop/session.svelte.ts` | The map's state, shared by the menus, the windows and the workbench |
| `src/lib/desktop/frame.ts` | A page inside a window talking to the map around it |
| `src/lib/desktop/*.svelte` | The menu bar, a window, a page window, the palette, the find box |
| `src/lib/workbench/Workbench.svelte` | The workbench, loaded when an editor first uses it |
