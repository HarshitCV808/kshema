# Kshema design: the family's blister pack (Haldi and indigo)

Today's doses are a foil blister strip: one bubble per dose, in the tablet's own colour, popped when taken. Around it the app is warm cream paper, indigo for actions, turmeric (haldi) for what needs a look, red only for danger. It is an **Operate** surface: the look lives in type, colour, the strip and one motion; controls stay standard. Chosen 1 Dec 2026 from three mocked directions and four palettes; it replaces the Family Health Notebook.

## Colors

Tokens live in `public/styles.css` and use `light-dark()`. Dark mode has its own values, not inverted ones.

| Token | Light | Dark | Job |
|---|---|---|---|
| `--paper` / `--tile` / `--tile-2` | #f7f0e3 / #fffbf3 / #efe5d2 | #15131c / #211e2a / #2b2736 | Page, raised tiles, sunken controls |
| `--ink` / `--ink-2` | #1f1a33 / #5c5444 | #f4efe6 / #bdb5a6 | Text and secondary text |
| `--indigo` | #26357a | #aab6ff | Buttons, links, the dock, chosen options |
| `--haldi` | #f2b632 | #f2b632 | Active dock tab, text selection, visit dates |
| `--haldi-soft` / `--haldi-ink` | #fae5b0 / #4a3500 | #3b3015 / #f6d27a | Reminder tiles (refills, visits) |
| `--green` | #1d7347 | #74d6a1 | Taken, in range, adherence bars |
| `--amber` | #8a5300 | #f0b85a | "Watch" readings, late doses |
| `--red` | #c81e2b | #ff9090 | Danger and Emergency only |
| `--foil-1…4`, `--bubble-*`, `--well` | warm silver | dusk purple-grey | The blister strip and its bubbles |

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

All live in `public/styles.css`. Tiles use `--r` (16px) and one elevation (`--lift`), never a border plus a shadow. Every target is at least 44px.

| Component | Class | Rules |
|---|---|---|
| Blister strip | `.strip`, `.strip-row`, `.cells`, `.blister`, `.well`, `.capsule` | Foil gradient tile; a row per time of day with "n of m"; each dose a 64px bubble with its tablet, name and dose; taken = popped well with a check and the time in green. |
| Dock | `.tabs` | Floating indigo pill at the bottom on every width; active tab is haldi. Icon and word always. |
| Button | `.btn` | Indigo, 48px, 14px radius, Bricolage 700, presses to 0.97. `.quiet` (sunken tile), `.danger` (red), `.small`, `.big`. |
| Tile | `.card`, `.vital-tile`, `.med`, `.menu a` | Cream tile, 16px radius, `--lift` shadow, lifts 2px on hover where it is a link. |
| Reminder | `.note` | Haldi-soft tile with an icon; `.note.danger` is red-soft. |
| Avatar | `.cover`, `.cover.lg` | Circle in the person's colour with their first grapheme (works for Kannada and Hindi names). |
| Tablet | `.med-dot` | The medicine's capsule, tilted, in its colour. |
| Level | `.badge`, `.lvl-word` | Word plus colour: green, amber, red, sky; urgent is solid red. |
| Segmented control | `.seg` | Sunken tile; the chosen option turns indigo. |
| Medical ID | `.id-card` | Indigo header with the blood group on a cream chip in red. |
| Sheets | `dialog` | Paper sheets from the bottom on phones, centred 600px cards from 640px. |

## Signature move

Tapping a dose (or "mark all taken") pops its bubble: the well presses in (0.42s, exponential ease-out), the tablet tilts and drops out, and a check settles in, then the time appears. It is the only decorative motion. Under `prefers-reduced-motion` the bubble shows popped at once.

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
