# Kshema design: the family health notebook

<!-- impeccable:design-map -->
Map: public/styles.css
Map: public/fonts
Full: .impeccable/design-full.md (read a section when you need its detail)

## Colors

Tokens in `public/styles.css` use `light-dark()`. `--blue` #2340a8 is for actions, `--green` #1d7a4a for done and in range, `--red` #c4162a for danger only, `--sticky` #ffe58a for reminders, and `--amber` #8a5a0b for "watch". Every status colour also carries a word.

## Typography

Fonts are self-hosted in `public/fonts`. Baloo 2 is for headings, Hind for 17px body text, and Kalam for handwritten accents only (dates, taken times, cover names). `:lang(kn)` swaps in the Kannada families, and `data-text="large"` sets 125%.

## Components

The components are `.btn`, `.card`, the `.note` sticky note, the `.cover` notebook cover, the `.dose` row with an ink tick, `.badge` levels, the `.seg` control, `.chip`, `.quick-btn`, `.id-card` and `dialog` sheets. Each pairs an icon with a word and has a target of at least 44px.
