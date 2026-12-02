---
version: 1
slug: "src-views-changelog-tsx"
primary_target: "src/views/Changelog.tsx"
related_targets: []
---

# Changelog (/changelog)

Scope: a Read surface inside Relay's established Paper & Ink world. Visitor: the one developer running Relay, after an update or when curious what a version holds. Job: learn what changed in the version they run and what is new since they last looked, then get back to work. Source: `apps/web/src/changelog/notes/*.{en,id}.md`. Not in the nav menu; doors are the version badge, Settings → About, the palette and a one-line update notice.

## Direction contract

THESIS: The changelog is a pile of printed release sheets, newest on top; scrolling lifts each sheet off the pile to reveal the one beneath. Refuses the category default of one long undifferentiated feed with date headers.

OWN-WORLD: Paper & Ink only: card-paper sheets with a hairline edge and a soft halo, poster uppercase sans for versions, Instrument Serif italic for each release's headline, 11px micro labels, a dark terminal strip for the update command, the dream violet emphasis ink only for "new for you".

STORY: The visitor sees the version they run on the top sheet, reads what it brought by area, notices which sheets are new since last time, searches or filters by area across all releases, and copies the update command.

FIRST VIEWPORT: Left, the title row with search and area chips above the top sheet: version in display type, serif headline, date and counts, then its first areas. Right, a thin sticky spine of every version with the running one and unseen ones marked. Phone: spine becomes a horizontal strip above the pile.

FORM: Stacked sheets; seed: none (pinned): the user locked "Stacked sheets" ("Each release is a paper sheet in a pile, newest on top") from three dealt structures in the structured-question fallback. Signature interaction: sheets stick when their bottom reaches the viewport and the next sheet slides over them; the covered sheet scales back and dims. Reduced motion: stacking without scale or dim.

FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance
