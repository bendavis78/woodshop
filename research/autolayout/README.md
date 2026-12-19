# Auto layout (retired 2026-12-19)

The first prototype's optimizer: it chose each part's show face and grain, wrapped the grain round corners,
matched identical parts, cut touching parts as one piece and scored the figure (centred cathedral, rings across
the face, clear of the pith). Retired because the app should not make aesthetic choices: it packs the parts and
the user arranges them. Kept as a frozen, runnable snapshot: `node --test research/autolayout/`.
