# Verification Gate: One-Look Picture

Use when a visible change has a result the owner will judge. The picture shows the change at a glance. It explains; it is never evidence. The full check still covers everything else.

## Make it

Build a small local HTML page beside the screenshots, then capture it with the headless browser that is already installed. Install nothing:

```
"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" --headless --disable-gpu --hide-scrollbars --window-size=440,700 --screenshot="$(pwd)/verification/screenshots/one-look.png" "file://$(pwd)/verification/screenshots/one-look.html"
```

Example `one-look.html`, with neutral content. Each part crops one screenshot with CSS, so no image tool is needed. Set `left`, `top`, and `width` so the item sits in each box. The page is 400 px wide:

```html
<!doctype html>
<meta charset="utf-8">
<style>
  body { margin: 0; width: 400px; font: 15px/1.4 system-ui, sans-serif; color: #111; background: #fff; }
  .part { margin: 12px; border: 2px solid #333; border-radius: 8px; overflow: hidden; }
  .label { padding: 8px 10px; color: #fff; font-weight: 600; }
  .label small { display: block; font-weight: 400; }
  .old .label { background: #9a3412; }
  .new .label { background: #166534; }
  .crop { position: relative; height: 200px; overflow: hidden; }
  .crop img { position: absolute; left: -40px; top: -300px; width: 900px; }
</style>
<div class="part old">
  <div class="label">OLD · FAIL<small>The button is off screen.</small></div>
  <div class="crop"><img src="old-1.png"></div>
</div>
<div class="part new">
  <div class="label">NEW · PASS<small>The same button is on screen.</small></div>
  <div class="crop"><img src="new-1.png"></div>
</div>
```

If no headless browser runs, hand over the cropped screenshots, each with its label as a caption.

## Rules

1. **When.** A visible change with a result the owner will judge. Use screenshots that already exist. Take a new one only if the needed moment is missing.
2. **One item.** Show the single item that best shows the claim. If many things changed, show the clearest one, and say in the report what the picture leaves out.
3. **Same moment.** The old and new parts use the same steps, data, and screen.
4. **Crop.** Show the item plus enough around it to find it. Everything must be readable at 400 px wide.
5. **Label.** Give each part a colored bar with the version, a verdict word, and one short plain sentence on what to look at. Color never works alone. Add no arrows or notes unless the item is still hard to find.
6. **Wrong place.** If something moved, also show where it is now. Use two parts, three at most.
7. **No old version.** Show only the new one, and say "new only, no earlier version" in its label. Never invent a before. Never edit what a screenshot shows.
8. **Handover check.** Look at the finished picture alone. If it needs an explanation, re-crop or relabel. Every label must be true of the pixels under it.

Save the result as `one-look.png` in the evidence `screenshots/` folder, with `one-look.html` beside it so the picture can be rebuilt. Originals stay unchanged.
