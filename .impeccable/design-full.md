# Kshema design: the family's blister pack (Haldi and indigo)

Today's doses are a foil blister strip: one bubble per dose, in the tablet's own colour, popped when taken. Around it the app is warm cream paper, indigo for actions, turmeric (haldi) for what needs a look, red only for danger. It is an **Operate** surface: the look lives in type, colour, the strip and one motion; controls stay standard. Chosen 1 Dec 2026 from three mocked directions and four palettes; it replaces the Family Health Notebook.

## Colors

Tokens live in `public/styles.css` and use `light-dark()`. Dark mode is **warm charcoal**, the same paper at night (chosen 1 Dec 2026), with its own values, not inverted ones. Higher surfaces are lighter in the dark: paper, then tiles, then sheets (`--raised`); sunken controls (`--tile-2`) are darker and carry a see-through edge. Brand colours come in pairs: a fill (`--indigo`, `--red`) with text on top, and an ink (`--indigo-ink`, `--red-ink`) for text and icons on the page, so dark mode never needs lavender fills.

| Token | Light | Dark | Job |
|---|---|---|---|
| `--paper` / `--tile` / `--raised` / `--tile-2` | #f7f0e3 / #fffbf3 / #fbf6ec / #efe5d2 | #171512 / #221f1a / #2b2721 / #12100d | Page, tiles, sheets, sunken controls |
| `--line` / `--line-strong` | ink at 13% / 55% | paper-white at 13% / 50% | See-through borders that blend on any surface |
| `--ink` / `--ink-2` | #1f1a33 / #5c5444 | #f3eee4 / #b8ae9c | Text and secondary text |
| `--indigo` (fill) / `--indigo-ink` (text) | #26357a / #26357a | #3d4fc4 / #9bb4ff | Buttons, the dock, chosen options / links and icons |
| `--haldi` | #f2b632 | #f2b632 | Active dock tab, text selection, visit dates |
| `--haldi-soft` / `--haldi-ink` | #fae5b0 / #4a3500 | #f2b632 / #2b1e00 | Reminder tiles: soft by day, solid turmeric at night |
| `--green` | #1d7347 | #74d6a1 | Taken, in range, adherence bars |
| `--amber` | #8a5300 | #f0b85a | "Watch" readings, late doses |
| `--red` (fill) / `--red-ink` (text) | #c81e2b / #c81e2b | #d6303a / #ff8a8a | Emergency and danger only; white on the fill is 4.8:1 in the dark |
| `--foil-1…4`, `--bubble-*`, `--well` | warm silver | brushed steel | The blister strip and its bubbles, mixed in OKLCH |

Rules:
- Red never decorates; Emergency is always solid red with its word.
- Every status colour comes with a word ("Slightly high", "In range").
- Tablet colours (`PILL_COLORS` in `app.js`) follow the medicine everywhere: bubble capsule, medicine list, chart-free.

## Typography

All fonts are self-hosted in `public/fonts`, so they work offline.
- **Bricolage Grotesque** (variable, 200 to 800) for headings, big numbers, buttons and the dock. Latin only; Kannada and Devanagari glyphs fall through to Baloo Tamma 2 and Baloo 2.
- **Hind / Hind Mysuru** for 17px body text; `:lang(kn)` puts Hind Mysuru first.
- Headlines go large and tight: Today's headline is `clamp(2.5rem, 9vw, 3.6rem)` at -0.035em. `data-text="large"` raises everything to 125%.

## Components

All live in `public/styles.css`. Tiles use `--r` (16px) and one elevation (`--lift`), never a border plus a shadow. Inner corners match their container (radius minus the gap: the strip button is 10px inside the 16px strip, the send button 16px inside the 22px composer). Pills are kept only for the dock and the person chip; buttons, Emergency, chips (12px) and level badges (6px) are squarer. Every target is at least 44px.

| Component | Class | Rules |
|---|---|---|
| Blister strip | `.strip`, `.strip-row`, `.cells`, `.blister`, `.well`, `.capsule` | Foil gradient tile; a row per time of day with "n of m"; each dose a 64px bubble with its tablet, name and dose; taken = popped well with a check and the time in green. |
| Dock | `.tabs` | Floating indigo pill at the bottom on every width; active tab is haldi. Icon and word always. |
| Button | `.btn` | Indigo, 48px, 14px radius, Bricolage 700, presses to 0.97. `.quiet` (sunken tile), `.danger` (red), `.small`, `.big`. |
| Tile | `.card`, `.vital-tile`, `.med` | Cream tile, 16px radius, `--lift` shadow, lifts 2px on hover where it is a link. |
| Grouped list | `.menu-groups`, `.menu` | More screen: two titled groups (Records; Settings and help), each one tile with rows split by a see-through line, not a wall of cards. |
| Demo and empty states | `.empty-strip`, `.note.demo`, `.demo-offer` | Empty Today shows the foil with three empty bubbles, Add medicine and "Try it with a demo family" (only while nothing is saved); demo data carries an indigo note with "Start my own". |
| Privacy and terms | `#privacy`, `.prose`, `.privacy-more` | A page in three languages, also expandable on the welcome sheet; the Gemini line shows only when Gemini is the provider. |
| Reminder | `.note` | Haldi-soft tile with an icon; `.note.danger` is red-soft. |
| Avatar | `.cover`, `.cover.lg` | Circle in the person's colour with their first grapheme (works for Kannada and Hindi names). |
| Tablet | `.med-dot` | The medicine's capsule, tilted, in its colour. |
| Level | `.badge`, `.lvl-word` | Word plus colour: green, amber, red, sky; urgent is solid red. |
| Segmented control | `.seg` | Sunken tile; the chosen option turns indigo. |
| Medical ID | `.id-card` | Indigo header with the blood group on a cream chip in red. |
| Sheets | `dialog` | Paper sheets from the bottom on phones, centred 600px cards from 640px. |

## Signature move

Tapping a dose (or "mark all taken") pops its bubble: the well presses in (0.42s, exponential ease-out), the tablet tilts and drops out, and the check blurs in and settles, then the time appears. It is the only decorative motion. Under `prefers-reduced-motion` the bubble shows popped at once.

## Layout

- Phone: top bar (avatar chip, search, Emergency with its label), content, floating dock.
- 900px and up: the same dock, centred; the top bar aligns to the 1120px content column; Today splits into strip (left) and readings, quick actions and reminders (right).
- Print: the doctor summary and medical ID print clean, without the dock or top bar.

## Charts

Readings are inline SVG on a plain paper panel: indigo for upper BP, amber-brown for lower, a green band for the usual range, a stat row beneath. In the 7-day adherence bars, hatching marks days with no doses due.

## Accessibility

Icons always with words; 44px targets; themed focus ring (indigo, haldi on dark and in the dock); each bubble is a button with `aria-pressed` and a full label ("Metformin, 1 tab, 500 mg, After food, Night. Mark as taken"); large-text setting; English, Kannada and Hindi; offline app shell.

## Finish review (1 Dec 2026)

- Checked every screen at 390px and 1440px, light and dark, English and Kannada, plus the welcome, switcher, add-medicine and emergency sheets, and a tap on a dose (pressed, animated, time shown, headline updated).
- Fixed in this pass: mid-word breaks in bubble names, dock labels spilling out of the active pill, stretched avatars in the switcher, leftover "notebook" wording in three languages, a doubled strength in the dose label, an overshoot curve on the pop.
- Detector: one advisory left, the hatched "no doses due" bars (texture that carries data).
- Verdict: ships.

## Second pass (1 Dec 2026, from the user's reference videos)

- Dark mode rebuilt as warm charcoal: no lavender fills, solid turmeric reminders, steel foil, red Emergency at 4.8:1.
- From "10 niche design hacks": concentric radii, alpha borders, OKLCH gradients, a blurred icon swap on the dose check, dark-mode depth (higher is lighter). Already in place: `dvh` units.
- From the "AI slop" checklists: fewer pills, no wall of cards on More, a privacy and terms page; already true: no purple gradients, no emoji icons, no fake metrics or reviews, no em dashes, a real favicon.
- Checked at 390px and 1440px, light and dark, plus the first-run demo flow. Detector: only the hatched "no doses due" bars remain (data texture). Verdict: ships.

## Third pass (1 Dec 2026): less bland, livelier

Chosen by the user after "the UI still looks a bit bland":
- **Indigo band** (`--band` #26357a, dark #232a66): the top bar and each screen's title sit on indigo, with the headline in cream and the key number in turmeric (`.roll`); the page meets it with a 26px rounded cream edge (`.page-head::after`). Buttons in the band are turmeric; quiet ones are see-through white. The browser bar matches the band.
- **Colour with meaning**: medicine cards are tinted with their tablet colour, reading tiles and cards with their level (green, amber, red, sky), family cards with the person's colour, and each More row has its own colour chip.
- **Motion** (from the "20 practical animation tips" video, built with the animate and emil-design-eng rules; curves `--ease-out` cubic-bezier(0.23, 1, 0.32, 1), `--ease-in-out` (0.77, 0, 0.175, 1), `--ease-drawer` (0.32, 0.72, 0, 1)):
  - screens stagger in only when opened (band first, then content, then bubbles; 320ms, 40 to 35ms steps), never on re-renders after a tap
  - the dock's turmeric highlight is a clipped copy of the bar, so it slides between tabs (clip-path, 280ms ease-in-out)
  - the doses-left number rolls to its new value (WAAPI, 280ms, with a 3px blur), and the slot counter bumps 1 to 1.3 to 1
  - sheets rise with the drawer curve (460ms) and leave faster (200ms); on desktop they scale from 0.96, never from 0
  - every pressable tile scales to 0.97 on press; hover lifts only with a mouse (`hover: hover` and `pointer: fine`)
  - reduced motion keeps a 200ms fade, no movement
  - Skipped on purpose: moving along arcs (nothing in Kshema travels diagonally).
