# Jelly Buddy

Squishy jelly buddies with googly eyes. Drag them, fling them, poke them, dress them up, or turn any SVG into one.

**Live:** https://jelly-buddy.vercel.app

## What you can do

- **Play** — drag a buddy to stretch it, throw it into the others, tap it to poke it. Buddies squash when they land, stack on each other, get back on their feet like a roly-poly toy and hop back into a tidy row.
- **Library** — pick a colour, then drag any of the eight shapes onto the floor (or tap to add). Drag a buddy back onto the library to put it away. Up to six at a time.
- **Your own SVGs** — upload, drop or paste any SVG and it becomes a buddy with its own colours. Uploads stay in the library so you can add them again.
- **Materials** — Jelly (glossy), Soft (matte soft-touch) and Felt (fuzzy, velvety).
- **Eyes** — Dots that blink, Googly eyes that rattle around, or none. Drag an eye to move it.
- **Edit mode** — press Edit, tap a buddy, then give it a beret, round glasses, sunglasses or frog eyes, move its eyes, or remove it. Press Done (or Escape) to go back to playing.
- **Collapsible library** — fold the sidebar away for a clean stage; it remembers your choice.

## How it works

No framework, no build step: one HTML page, one stylesheet and one script drawing to a `<canvas>`.

- **Shapes** — every SVG is rasterised once. The script traces its outline into a set of points and a convex hull.
- **Physics** — a shape-matching soft body. Each step it fits the best rotation and stretch to the current points, pulls them back towards that shape (capped, so a hard landing can't flatten it) and lets the whole body wobble. Buddies collide with each other using a separating-axis test on their hulls.
- **Materials** — baked into the texture once per material. Soft and Felt treat a blurred copy of the outline as a height map and light it like a cushion; Felt adds edge sheen, fibres and a fuzzy outline. Jelly uses rim lights and a sheen.
- **Eyes** — googly pupils are loose discs simulated against the body's acceleration; dot eyes glance and blink.

## Run it locally

Any static file server works:

```sh
npx serve .
# or
python3 -m http.server
```

Then open the address it prints. Opening `index.html` directly also works.

## Credits

Created by [Krutik Raut](https://x.com/krutikkkkkkkkk). Fonts: [Modak](https://fonts.google.com/specimen/Modak) and [Nunito](https://fonts.google.com/specimen/Nunito) from Google Fonts (SIL Open Font License).

## License

[MIT](LICENSE)
