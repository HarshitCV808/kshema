# Kshema design: the family health notebook

Kshema looks like a notebook a grown-up child keeps for their parents' health: white paper, ballpoint-blue writing, a green tick when a dose is taken, and a kraft cover for each person. It is an **Operate** surface. The look comes from type, colour and one signature move. The controls are standard so they stay easy to use.

## Colors

Every token is set in `public/styles.css` with `light-dark()`. Dark mode uses its own values, not inverted ones.

| Token | Light | Dark | Job |
|---|---|---|---|
| `--paper` / `--sheet` | #fbfcfe / #ffffff | #10141f / #171c2a | Page and card surfaces |
| `--ink` / `--ink-2` | #1b2337 / #4a5470 | #e8ecf6 / #a9b2c8 | Text and secondary text |
| `--blue` | #2340a8 | #9ab0ff | Actions, links, the current tab (ballpoint ink) |
| `--green` | #1d7a4a | #6fd39c | Done: ticks, taken times, in-range readings |
| `--red` | #c4162a | #ff8f8f | Danger only: Emergency, red-flag cards, high lab values |
| `--sticky` | #ffe58a | #4a3d0e | Reminders such as refills and upcoming visits (sticky notes) |
| `--amber` | #8a5a0b | #f0b85a | "Watch" readings, as-needed medicines |
| `--series-1` / `--series-2` | blue / ochre | | The two lines of the BP chart (upper and lower) |

The rules:
- Red is never used for decoration.
- Every status colour comes with a word ("High", "In range") and, where it fits, an icon.
- Kraft covers get their colour from the person, not from rank.

## Typography

All fonts are self-hosted in `public/fonts` (Latin, Kannada and Devanagari subsets), so they work offline.

- **Baloo 2 / Baloo Tamma 2** for headings: rounded and friendly, with Kannada support.
- **Hind / Hind Mysuru** for body text, at 17px. Under `data-text="large"` it rises to 125%.
- **Kalam** for handwritten accents only: the date on Today, the time a dose was taken, the name on each cover.

`:lang(kn)` swaps in the Kannada families.

## Components

All live in `public/styles.css`. Radius is `--r` (14px) unless noted; every interactive target is at least 44px tall.

| Component | Class | Rules |
|---|---|---|
| Button | `.btn` | Ballpoint blue, 46px tall, 12px radius, presses to 0.97. Variants: `.quiet` (sheet with a strong line), `.danger` (red, destructive or emergency only), `.small` (40px), `.big` (54px). Always icon plus word. |
| Card | `.card` | Sheet surface, 1px line, 16px x 18px padding. `.card.soft` is the blue-tinted callout (next dose). |
| Sticky note | `.note` | Yellow `--sticky` with a dog-ear corner (4px 4px 4px 14px) and a small drop shadow, for reminders only. `.note.danger` drops the paper look for a plain red-soft panel. |
| Notebook cover | `.cover`, `.cover.lg` | Kraft colour per person with a spine shadow and a white Kalam label. 34x40px in the header, 60x72px in Family. |
| Dose row | `.dose`, `.box`, `.dose-when` | A checkbox square that fills with the green ink tick; the taken time is in Kalam green. Taken rows dim their name. |
| Status badge | `.badge` + `.lvl-watch`, `.lvl-high`, `.lvl-low`, `.lvl-urgent` | Pill with a word (In range, Slightly high, High, Low, Urgent). Green, amber, red-soft, sky; urgent is solid red. |
| Segmented control | `.seg` | Radio group on `--sheet-2`; the chosen option lifts onto the sheet in blue. Used for language, theme, text size and chart range. |
| Chip | `.chip`, `.chip-btn` | Pill checkboxes and radios for the symptom check, and suggestion buttons in Ask. |
| Quick action | `.quick-btn` | Three-up icon-over-word tiles on Today (Log reading, Not feeling well, Medical ID). |
| Medical ID | `.id-card` | 18px radius, header on `--sheet-2` with the blood group in a red outlined box, definition list below. |
| Sheet and dialogs | `dialog`, `#sheet`, `#emergency`, `#confirm` | Bottom sheets on phones, centred 600px cards from 640px up. Emergency uses red heading and red call buttons, no border accent. |

## Signature move

When a dose is marked taken, a green ink tick draws itself stroke by stroke (`.ink-tick.fresh`, stroke-dashoffset). This is the only decorative motion. Under `prefers-reduced-motion` it appears already drawn.

## Layout

- **Phone:** a top bar (person chip, search, Emergency with its label always visible) and five bottom tabs with icon and word.
- **≥900px:** the tabs become a left rail and content sits beside it, up to 1340px wide.
- **Sheets and dialogs:** bottom sheets on phones, centred cards on desktop.
- **Print:** the doctor summary and the medical ID print cleanly. The nav and other chrome are hidden.

## Charts

- Readings are drawn as inline SVG on graph paper (a measurement surface, so the grid is data, not decoration).
- A green band shows the usual healthy range. BP uses two series with a legend.
- Under each chart is a stat row: average, highest, lowest, in range.
- In the 7-day adherence bars, hatching marks days with no doses due.

## Accessibility

- Icons always come with words.
- Targets are at least 44px and focus rings are visible.
- `aria-live` is used for search results and chat replies.
- Every dialog is a real `<dialog>`.
- There is a large-text setting and a skip link.
- The interface is translated into English, Kannada and Hindi.
- An offline app shell is served through a service worker.

## Finish review (30 Nov 2026)

- **Checked:**
  - Screens: every view (Today, Medicines, Readings, Ask, Symptom check, Family, Medical ID, Doctor summary, Lab reports, Settings, Help).
  - Sheets: welcome, person switcher, search, emergency.
  - Conditions: phone at 390px and desktop at 1440px, light and dark mode, English and Kannada.
- **Fixed in this pass:**
  - Header overflow on phones.
  - Desktop gap between the rail and the content.
  - The emergency card stretching the page because `nowrap` leaked from the lab-flag style.
  - Search returning nothing because of a duplicate input id.
  - "1 medicines".
  - A thick accent border on the rounded emergency sheet.
- **Detector:** four advisories remain, all deliberate:
  - the chart grid (a measurement surface)
  - the hatched "no doses" bar (texture that encodes data)
  - the typing dots (shown only while a reply is generating)
- **Verdict:** ships. No raster images ship; every icon and cover is SVG or CSS.
