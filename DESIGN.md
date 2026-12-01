# Kshema design: the family's blister pack (Haldi and indigo)

<!-- impeccable:design-map -->
Map: public/styles.css
Map: public/fonts
Full: .impeccable/design-full.md (read a section when you need its detail)

## Colors

Tokens in `public/styles.css` use `light-dark()`:
- cream paper `--paper` #f7f0e3, with tiles a shade lighter
- indigo `--indigo` #26357a for actions and the dock
- turmeric `--haldi` #f2b632 for the active tab and reminders
- warm silver foil for the dose strip
- `--green` #1d7347 for taken and in range, `--amber` #8a5300 for "watch", `--red` #c81e2b for danger and Emergency only

Each medicine keeps its tablet colour everywhere, and every status colour also carries a word.

Dark mode is warm charcoal (`#171512` paper, `#221f1a` tiles), with deep indigo `#3d4fc4` fills and `--indigo-ink` `#9bb4ff` for text, solid turmeric reminders and red `#d6303a` Emergency. Borders are see-through (`--line`).

## Typography

Fonts are self-hosted in `public/fonts`:
- Bricolage Grotesque for headings, big numbers, buttons and the dock
- Hind and Hind Mysuru for 17px body text
- Baloo 2 and Baloo Tamma 2 for Devanagari and Kannada headings

`data-text="large"` sets 125%.

## Components

- The blister strip (`.strip`, `.blister`, `.well`, `.capsule`): one bubble per dose, which pops when taken.
- The floating indigo dock (`.tabs`), where the active tab is haldi.
- Indigo `.btn`.
- Cream tiles (`.card`, `.vital-tile`, `.med`) with one shadow and no borders.
- Haldi `.note` reminders.
- Round `.cover` avatars.
- `.badge` and `.lvl-word` levels.
- The `.seg` control, the `.id-card` and `dialog` sheets.

Every control has a word with its icon and a target of at least 44px.
