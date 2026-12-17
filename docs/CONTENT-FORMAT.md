# Little Loops - Content Format Reference

This is the reference for every content file in Little Loops: what each field means, the
coordinate systems, the rules the game applies, and how to add content safely. It is written
for two readers:

- **people** editing levels and art by hand, and
- **an AI content generator** that will produce new levels, art parts, Loop Machine rounds and
  (later) stories.
  Give it this document plus the matching JSON Schema from `schemas/`, then run the validators
  on whatever it produces and feed any `ERROR` lines back to it.

All content is plain JSON under `data/`. Rendering code never hard-codes content, so a new file
that passes the validators simply works. Renderers also sanitize at runtime (numbers coerced,
path data whitelisted), so bad content cannot inject markup. That runtime check is a safety net,
not a gate: **only ship content that passes `node tools/validate.mjs`**. A broken coloring part
(or Loop Machine round) is skipped at runtime with a console warning and the screen still opens
with the rest, but it silently disappears from the game; robot level fields are clamped to safe
defaults instead of rejected. Only `node tools/validate.mjs` reports these as errors.

Contents

1. [Files at a glance](#1-files-at-a-glance)
2. [Rules for every file](#2-rules-for-every-file)
3. [Coordinate systems](#3-coordinate-systems)
4. [Coloring parts](#4-coloring-parts-coloring-parts1)
5. [Robot levels](#5-robot-levels-robot-levels1)
6. [Loop Machine rounds](#6-loop-machine-rounds-machine-rounds1)
7. [Module registry](#7-module-registry-app-registry1)
8. [Story Movie](#8-story-movie-story1-story-colors1)
9. [Chess lessons and puzzles](#9-chess-lessons-and-puzzles-chess-content1)
10. [Puzzle Box settings and pictures](#10-puzzle-box-settings-and-pictures-puzzles1)
11. [Loop School](#11-loop-school-school-index1-school-pictures1-school-skills1)
12. [Story Maker](#12-story-maker-maker-lines1-saved-movies)
13. [How to add new content safely](#13-how-to-add-new-content-safely)
14. [Tools](#14-tools)

---

## 1. Files at a glance

| File | Format id (`"schema"`) | JSON Schema | Checked by | Loaded by |
|---|---|---|---|---|
| `data/app.json` | `app-registry/1` | `schemas/app-registry.schema.json` | `tools/validate.mjs` | `js/app.js` (home tiles, routes) |
| `data/robot/levels.json` | `robot-levels/1` | `schemas/robot-levels.schema.json` | `tools/validate-levels.mjs` | `js/modules/robot/levels.js` |
| `data/coloring/animals.json` | `coloring-parts/1` (`kind: animal`) | `schemas/coloring-parts.schema.json` | `tools/validate-art.mjs` | `js/modules/coloring/parts.js` |
| `data/coloring/accessories.json` | `coloring-parts/1` (`kind: accessory`) | same | same | same |
| `data/coloring/backgrounds.json` | `coloring-parts/1` (`kind: background`) | same | same | same |
| `data/machine/rounds.json` | `machine-rounds/1` | `schemas/machine-rounds.schema.json` | `tools/validate-machine.mjs` | `js/modules/machine/machine.js` |
| `data/games/chess.json` | `chess-content/1` | `schemas/chess-content.schema.json` | `tools/validate-chess.mjs` | `js/modules/games/games.js` (chess lessons and puzzles) |
| `data/puzzles/puzzles.json` | `puzzles/1` | `schemas/puzzles.schema.json` | `tools/validate-puzzles.mjs` | `js/modules/puzzles/puzzles.js` (Puzzle Box tiers of all four kinds and the curated pictures) |
| `data/school/index.json` | `school-index/1` | `schemas/school-index.schema.json` | `tools/validate-school.mjs` | Loop School (`js/modules/school/content.js prepareContent`): jar, bands, subjects |
| `data/school/pictures.json` | `school-pictures/1` | `schemas/school-pictures.schema.json` | same | same: the picture bank |
| `data/school/math.json` | `school-skills/1` | `schemas/school-skills.schema.json` | same | same: the Math skills (one file per subject) |
| `data/stories/stories.json` | `story/1` | `schemas/story.schema.json` | `tools/validate-story.mjs` | Story Movie (`js/modules/story/story.js`) |
| `data/stories/colors.json` | `story-colors/1` | `schemas/story-colors.schema.json` | `tools/validate-story.mjs` | same (`cast.js loadArt`) |
| `data/stories/props.json` | `coloring-parts/1` (`kind: prop`) | `schemas/coloring-parts.schema.json` | `tools/validate-art.mjs` (`validateProps`) | same (`cast.js loadArt`): the story props |
| `data/maker/lines.json` | `maker-lines/1` | `schemas/maker-lines.schema.json` | `tools/validate-maker.mjs` | Story Maker (`js/modules/maker/lines.js prepareLines`): the say-line menu and scene openers |

`node tools/validate.mjs` runs everything: JSON parsing of every `data/**/*.json`, the registry
checks, the level, Loop Machine and art validators, story cross-references, schema conformance
of every file, a check that the offline cache list is current, and the spoken-text rules of
section 2 across every file.

**The folder decides the format.** Every JSON file in `data/robot/` is checked as
`robot-levels/1`, in `data/coloring/` as `coloring-parts/1`, in `data/machine/` as
`machine-rounds/1`, `data/stories/colors.json` as `story-colors/1`, `data/stories/props.json` as `coloring-parts/1`, any other file in `data/stories/` as `story/1`, every file in `data/maker/` as `maker-lines/1`, `data/games/chess.json` as
`chess-content/1`, in `data/puzzles/` as `puzzles/1`, `data/school/index.json` as `school-index/1`, `data/school/pictures.json` as `school-pictures/1`, any other file in `data/school/` as `school-skills/1`, and `data/app.json` as `app-registry/1`, whatever its `"schema"` field says; a different or missing value there is an
**error** (so a typo such as `"robot-level/1"` cannot switch the checks off). A file elsewhere in
`data/` is checked by the schema whose format its `"schema"` field names. The app loads only the
files in the table; any other file in those folders gets a warning ("checked but not used").

**Errors vs warnings.** An `ERROR` means the content is rejected; fix it. A `WARNING` means it
works but deserves a look (style, size, layout). `tools/validate.mjs` reports every schema
violation as an error; the dedicated validators reject the same things and check more (geometry,
game rules, cross-references) than a schema can express.

## 2. Rules for every file

- UTF-8 JSON without a byte-order mark, 2-space indentation preferred. No comments in JSON.
- Every file starts with `"schema"`: the format id and version from the table above. An optional
  `"$schema"` key (before it) may point at the schema file for editor autocompletion (ignored by
  the app), e.g. `"$schema": "../../schemas/coloring-parts.schema.json"`.
- **Strict keys.** Only the fields documented here are allowed; unknown keys are errors (they
  usually mean a typo, e.g. `"widht"`).
- **Numbers are JSON numbers**, never strings (`12`, not `"12"`). Round coordinates to 1-2 decimals.
- **Ids** are lowercase letters, digits and dashes (`party-hat`, `r07`). Ids are save keys:
  progress and saved pictures refer to them, so **never rename, reuse or delete a published id**.
  New content gets new ids.
- **Spoken text** (`say`, `hint`, `explain`, `lockedSay`, story lines) is read aloud by
  text-to-speech because the players cannot read: one short, warm sentence, no symbols, emoji or
  markup (`< > { }`). **110 characters is a hard limit** (error: longer utterances get cut off);
  **15 simple words** is the guideline (the validators warn above it). Never scold: no "wrong",
  "fail" or "bad" aimed at the child.
- **Language.** All spoken and on-screen text (`say`, `hint`, `explain`, `lockedSay`, titles,
  part names, story lines, word-puzzle words) is **US English**: color, center, gray, favorite,
  mom, math. In word puzzles the spelling is the answer, so it must be US spelling.
- **Who checks the text rules.** `node tools/validate.mjs` enforces them for all content (its
  "Spoken text" section, plus each module's own checks): an **error** for `< > { }` or an emoji in
  a spoken line, a **warning** above 15 words, for scold words (only a warning, because "wrong"
  or "bad" can be real content, e.g. in an opposites puzzle) and for British spellings in spoken
  lines and Loop Machine words. The single-module `validate:*` scripts do not apply all of these
  (`validate-levels` checks none of them), so always run `validate.mjs` before shipping.
- **Paths** to app files are relative to `index.html` (`art/tiles/robot.svg`), never starting
  with `/`, never containing `..` or a URL: the app is served from a GitHub Pages sub-path and
  works offline, so it can only load its own files.
- **Original content only.** No copyrighted or trademarked characters, logos, brand names or
  text in pictures.

## 3. Coordinate systems

All art uses SVG conventions: origin at the **top-left**, x grows to the right, **y grows down**.

```
   THE SCENE: 600 x 600 units (backgrounds draw here directly)

   x: 0           120                                    480         600
 y:0  +----------------------------------------------------------------+
      |  sky, sun, clouds, far-away things                             |
      |                  room for hats and balloons                    |
      |                  (up to ~210 units above the box)              |
  210 |            +======================================+            |
      |            |(0,0)  ANIMAL BOX 300 x 300 units     |            |
      |            |       drawn at scale 1.2 = 360 x 360 |            |
      |            |                                      |            |
      |            |       head  *  (150, 56)             |            |
      |            |       eyes  *  (150,110)             |            |
      |            |       neck  *  (150,184)   hand *    | (250,166)  |
      |            |                                      |            |
      |            |     feet near y 285..295             |            |
  570 |            +======================================+ (300,300)  |
      |   ground                                                       |
  600 +----------------------------------------------------------------+

   STAGE BOX = where the animal box lands in the scene, set by "placement" in animals.json.
   The shipped animals.json uses { "x": 120, "y": 210, "scale": 1.2 }  ->  scene x 120..480,
   y 210..570 (360 units tall, about 210 units of headroom above it). If "placement" is
   omitted the renderer uses { "x": 150, "y": 270, "scale": 1 }  ->  x 150..450, y 270..570.
   scene point = (placement.x + boxX * scale, placement.y + boxY * scale)
```

| Space | Size / origin | Used by |
|---|---|---|
| **Scene** | 600 x 600, (0,0) top-left | backgrounds; story positions |
| **Animal box** | 300 x 300, (0,0) top-left of the box | animals and their anchors |
| **Accessory space** | around (0,0) = the attach point, about -110..110 | accessories |

**How an accessory is placed.** Each animal has four anchors `{ x, y, scale, rotate }` in
animal-box coordinates. An accessory names one anchor; the renderer puts the accessory's (0,0)
on that anchor, rotates it by `rotate` degrees (clockwise, around the anchor) and scales it by
`scale`. In SVG terms: `translate(placement) scale(placement.scale) translate(anchor.x anchor.y)
rotate(anchor.rotate) scale(anchor.scale)`. So accessories are drawn once, at a **reference
size**, and each animal's anchor scale adapts them.

```
   ACCESSORY ATTACH POINT CONVENTIONS   (accessory space, scale 1, y grows down, + marks (0,0))

   HEAD: hats            EYES: glasses                    NECK: bow ties           HAND: held things
                                                                                     .--.
        /\    y=-90                                                                 (    )  y=-170
       /  \                                                                          '--'
      /    \              .------.     .------.  y=-17    |\         /|  y=-20        |
     /______\  y=0       |   o    |---|    o   | y=0      | >--[+]--< |  y=0          |
         +                '------'  +  '------'  y=+17    |/         \|  y=+20        +  y=0
   bottom-center on +      x=-24  (0,0)  x=+24            centered on +            + = grip point
   ~90 wide              o = lens center, ~42x34          ~70 wide x 40 tall       (string end, cone)
```

| Anchor | Animal anchor goes at | Accessory (0,0) is | Reference size (scale 1) | Typical anchor scale |
|---|---|---|---|---|
| `head` | top of the head, centered, between the ears | bottom-center of the item | ~90 wide, rising to y ~ -90 (bobbles to ~ -110) | 0.85 - 0.95 |
| `eyes` | midpoint between the two eye centers | midpoint between the lenses | lens centers at x = -24 and +24 on y = 0, lenses ~42 x 34 | **(distance between eye centers) / 48** |
| `neck` | under the chin, where head meets body | center of the item | ~70 wide x 40 tall, centered | ~1.15 |
| `hand` | grip point of the raised paw on the picture's right (~x 250, y 166) | where the paw holds it | extends mostly upward, up to ~170 tall, about +-50 wide | ~1.1 |

Example: the cat's eyes are at x 122 and 178 (56 apart), so its `eyes` anchor is
`{ "x": 150, "y": 110, "scale": 1.167 }` (56 / 48), and every pair of glasses lands exactly on
its eyes.

## 4. Coloring parts (`coloring-parts/1`)

A child makes a picture in three taps (an **animal**, an **accessory** it wears or holds, a
**background** place), then taps closed areas to fill them from a 12-color palette, or a grown-up
prints the clean outline. Exactly three files exist, one per kind; to add art, **append items to
them** (the app loads only these three). A fourth kind, `prop`, uses the same format for Story
Movie's props (`data/stories/props.json`, section 8.4); Coloring never shows props. Rendering is done only by
`js/modules/coloring/scene.js`; at runtime any part failing `validatePart()` is skipped with a
console warning.

### 4.1 File structure

```json
{
  "schema": "coloring-parts/1",
  "kind": "animal",
  "placement": { "x": 120, "y": 210, "scale": 1.2 },
  "items": [ ... ]
}
```

| Field | Required | Meaning |
|---|---|---|
| `schema` | yes | Exactly `"coloring-parts/1"`. |
| `kind` | yes | `"animal"` in animals.json, `"accessory"` in accessories.json, `"background"` in backgrounds.json. Must match the file. |
| `placement` | animals only (optional) | Where the 300 x 300 animal box goes in the scene, for every animal: top-left `x`, `y` and `scale` (> 0). The shipped value is `{120, 210, 1.2}` (stage box x 120..480, y 210..570); if omitted the renderer uses `{150, 270, 1}`. Forbidden in the other two files. |
| `items` | yes | 1-24 parts in picker order. The picker is designed for **6** per file (warning otherwise). Ids unique within the file. |

### 4.2 Items

| Field | Animal | Accessory | Background | Meaning |
|---|---|---|---|---|
| `id` | yes | yes | yes | Stable id, `^[a-z0-9][a-z0-9-]*$`, max 40. |
| `name` | yes | yes | yes | Short human name (tile label for screen readers), max 40, e.g. `"Party hat"`. |
| `say` | recommended | recommended | recommended | Spoken when its tile is tapped: a short cheerful phrase, e.g. `"A cute kitty cat!"`. Missing: the app says `"<name>!"` (warning), and `npm run voice` records exactly that line. |
| `anchors` | **yes** | - | - | All four: `head`, `eyes`, `neck`, `hand`, each `{ x, y, scale?, rotate? }` in animal-box coordinates (0..300). `scale` > 0 (default 1), `rotate` -180..180 degrees (default 0). |
| `arm` | recommended | - | - | The raised paw as a rig for Story Movie's wave (Coloring ignores it): `{ "shapes": ["arm-right", "arm-right-line-1", ...], "pivot": { "x", "y" } }`. `shapes` names, by `id`, the arm region and every detail line drawn on it (give those lines ids too), one run in draw order; `pivot` is the shoulder (animal-box coords) it turns around. A `hand` accessory turns with it. Missing: warning, and Story Movie rocks the whole animal instead. |
| `anchor` | - | **yes** | - | Which animal anchor it attaches to: `head`, `eyes`, `neck` or `hand`. |
| `viewBox` | - | optional | - | `[minX, minY, width, height]` framing the accessory when drawn alone (default `[-110, -110, 220, 220]`). Rarely needed: the picker shows accessories on the chosen animal. |
| `shapes` | yes | yes | yes | The drawing (below). 1-200 shapes, at least one `region`. |

### 4.3 Shapes

Each shape is one SVG primitive: `type` chooses the geometry fields, `kind` chooses how it is
painted. Only the listed fields are allowed; all geometry fields are required (except `rx` on a
rect). Sizes must be greater than 0.

| `type` | Fields | Use for |
|---|---|---|
| `circle` | `cx cy r` | eyes, buttons, balls, sun, wheels |
| `ellipse` | `cx cy rx ry` | bodies, heads, bellies, feet, clouds |
| `rect` | `x y width height` + optional `rx` (corner radius >= 0) | houses, windows, hat brims, signs (round the corners) |
| `polygon` | `points` (>= 3 pairs, closed automatically) | mountains, roofs, stars, crystals |
| `polyline` | `points` (>= 2 pairs, open) | zig-zags, simple strings; never fillable |
| `line` | `x1 y1 x2 y2` | whiskers, rays, simple marks; never fillable |
| `path` | `d` (SVG path data) | organic outlines: tails, ears, arms, waves, hills |

- **`points`**: numbers separated by spaces/commas, e.g. `"330,450 465,295 600,450"`.
- **`d`**: only the path commands `M L H V C S Q T A Z` (upper case absolute, lower case
  relative), numbers, spaces and commas. Must start with `M`. **Close every region outline with
  `Z`** (an open outline leaves a gap; warning). Max 8000 characters.

Common optional fields on every shape:

| Field | Meaning |
|---|---|
| `id` | Region name, unique within the part (`"belly"`, `"ear-left"`, `"sky"`). **Give every region an id.** Saved colors are stored under `"<layer>:<partId>:<id>"` (layer `bg`, `animal` or `acc`, e.g. `animal:cat:belly`); without an id the array index is used and reordering shapes would scramble saved pictures (warning). |
| `w` | Outline width multiplier, > 0 and <= 3 (1 = standard). 0.6-0.8 for fine details (whiskers, fur marks, strings), 1.2-1.5 for emphasis. |

Outlines are drawn by the renderer at one constant thickness (5 scene units) on every layer and
at every scale. Never draw an outline as a filled shape.

#### Kinds

| `kind` | Looks like | Child can fill it? | Use for | Allowed on |
|---|---|---|---|---|
| `region` | white area with a dark outline | **yes** (tap to fill) | everything a child would want to color: body, belly, ears, hat, sky, hill, house | circle, ellipse, rect, polygon, path |
| `line` | outline/stroke only, no fill | no (taps pass through to the region below) | whiskers, smiles, eyebrows, fur marks, balloon strings, waves, grass blades | all types |
| `ink` | solid dark fill (`#2B2D42`, pure black in print) | no | pupils, noses, small buttons | all types |
| `white` | solid white, no outline | no | eye shine, highlights (put it after the ink it sits on) | circle, ellipse, rect, polygon, path |

A `line` or `polyline` has no inside, so it can only be `line` or `ink`.

#### Draw order

Shapes are painted in array order; later shapes cover earlier ones. Recommended order:
back regions first (tail, ears that tuck behind the head, body), then front regions (belly,
arms, feet, head, muzzle, eyes), then `line` details, then `ink`, then `white` highlights. A region drawn on top of
another hides that part of it: the hidden part can no longer be tapped, which is fine and
expected (the belly sits on the body).

### 4.4 Animals

Draw a friendly animal **facing the viewer**, inside its 300 x 300 box: centered on x 150, feet
resting near y 285-295, about 230-270 units tall, with the **right-hand paw (picture right,
near x 250, y 165) raised** to hold things. Hats and balloons may rise above the box (the scene
has ~210 units of headroom above the stage box at the shipped placement). Keep the animal
itself inside the box (warning otherwise). Provide all four anchors (see the table in
section 3); anchors outside the box are errors.

Give it an `arm` rig (section 4.2) so it can wave in Story Movie: the shipped animals use
`arm-right` plus its two paw lines `arm-right-line-1`, `arm-right-line-2` (the penguin:
`flipper-right` alone), pivoting at the shoulder, about (192, 214). Ids on `line` shapes do not
change saved pictures (only regions are saved). And add the animal's default colors and "yours"
line to `data/stories/colors.json` (section 8.3); the validator reports any region without one.

Current animals: `cat`, `dog`, `bunny`, `bear`, `penguin`, `dinosaur`.

### 4.5 Accessories

Draw around the attach point (0,0) at the reference size of its anchor (section 3), within about
110 units of (0,0) (warning if the drawing is more than 30 units away from (0,0)). Every
accessory must look right on **every** animal: the validator places each accessory on each
animal (placement + anchor transform) and warns if the accessory then reaches outside the
600 x 600 scene. Its summary line names the combination with the least room left, e.g.
`least room: bow-tie on bunny, 113.1 units from the bottom edge`. (The animals themselves are
checked once, against their own box and the scene.)

Current accessories: `party-hat`, `crown` (head), `sunglasses` (eyes), `bow-tie` (neck),
`balloon`, `ice-cream` (hand).

### 4.6 Backgrounds

Draw directly in the 600 x 600 scene. Recommended structure:

1. a full-size backdrop region first: `{ "type": "rect", "kind": "region", "id": "sky", "x": 0, "y": 0, "width": 600, "height": 600 }`,
2. big ground / water / floor shapes (the animal's feet are at y ~ 550-565 with the shipped placement),
3. a few chunky details near the edges and the top (sun, clouds, trees, a house, shells),
4. line details last.

The animal covers the **stage box** (x 120..480, y 210..570 with the shipped placement). Keep
that area simple (open ground): background regions hidden behind the animal cannot be tapped,
and slivers peeking out between the animal's legs are frustrating to color. Shapes may extend past the scene edge (they
are clipped; warning) but details and small regions should stay inside; a shape completely
outside the scene is an error.

Current backgrounds: `meadow`, `beach`, `space`, `underwater`, `snowy`, `farm`.

### 4.7 Art style guide (ages 4-7)

- **Chunky and simple.** Big closed regions: aim for at least **~22 units** across in scene
  units (the validator warns below **16**: too small for a finger). A picture should have about
  10-25 regions per part, and well under 100 shapes in total (warning above 100).
- **Closed outlines.** Every region is a closed shape; paths end with `Z`. No hairline gaps.
- **Readable silhouettes.** Front-facing, mostly symmetrical, friendly faces: big round eyes with a
  white shine, a small smile; no teeth, no frowns, nothing scary.
- **Few lines.** Use `line` details sparingly (fur marks, whiskers) and thinner (`w` 0.6-0.8).
- **No text, letters or numbers** in the art, no logos, no copyrighted or trademarked characters,
  no real brands. Everything original.
- **Print-friendly.** In print every region is white with black outlines, so the drawing must
  read well as a pure outline.
- **Consistency.** Match the existing parts: same outline weight (never draw your own outline),
  similar proportions, accessories that fit every animal.
- `say` lines are cheerful and short: `"A sleepy owl!"`, `"A rainy day!"`.

### 4.8 What the art validator checks

`node tools/validate-art.mjs` (also part of `tools/validate.mjs`) runs the renderer's own
`validatePart()` and then:

- **errors:** wrong `schema`/`kind`, unknown keys, malformed structure (e.g. `shapes` that is
  not an array, or a shape that is not an object), duplicate item ids, bad ids, numbers given as
  strings, missing geometry fields, sizes <= 0, path data with other characters / not starting
  with `M` / wrong number of values, polygons with too few points or odd numbers, `line` /
  `polyline` used as a region (or `white`), duplicate region keys, a part without regions,
  anchors outside the animal box, unknown accessory anchors, a shape completely outside its box,
  over-long `say`/`name`, more than 200 shapes or 24 items, a broken `arm` rig (unknown shape ids,
  shapes not one run in draw order, no region, pivot outside the box);
- **warnings:** not 6 items, missing `say`, an animal without an `arm` rig, regions without `id`, open region outlines, regions
  narrower than 16 scene units (at the real placement / anchor scale), animals reaching outside
  their box, background shapes past the scene edge, **any accessory that, worn by any animal,
  reaches outside the scene**, unusual anchor scales, accessories drawn far from (0,0), more
  than 100 shapes, `say` over 15 words.

Bounding boxes are geometric (outline thickness excluded) and exact for every shape type,
including path curves and arcs (relative commands are resolved, curve extremes and SVG arc
centers are computed; cross-checked against the browser's `getBBox()`). Two approximations
remain: a rotated anchor transforms the accessory's box corners (errs on the large side), and the
narrow-region check looks at a region's bounding box, so a thin diagonal sliver is not detected.

### 4.9 Minimal examples

A complete, valid set (one item per file; the validator will only warn that 6 are expected).

<!-- example: coloring animals -->
```json
{
  "$schema": "../../schemas/coloring-parts.schema.json",
  "schema": "coloring-parts/1",
  "kind": "animal",
  "placement": { "x": 120, "y": 210, "scale": 1.2 },
  "items": [
    {
      "id": "frog",
      "name": "Frog",
      "say": "A happy frog!",
      "anchors": {
        "head": { "x": 150, "y": 70, "scale": 0.9 },
        "eyes": { "x": 150, "y": 92, "scale": 1.25 },
        "neck": { "x": 150, "y": 182, "scale": 1.1 },
        "hand": { "x": 252, "y": 168, "scale": 1.1 }
      },
      "shapes": [
        { "type": "ellipse", "kind": "region", "id": "body", "cx": 150, "cy": 226, "rx": 82, "ry": 62 },
        { "type": "ellipse", "kind": "region", "id": "belly", "cx": 150, "cy": 240, "rx": 48, "ry": 38 },
        { "type": "path", "kind": "region", "id": "arm-right", "d": "M196 214 L240 176 A16 16 0 1 1 262 200 L216 236 Z" },
        { "type": "ellipse", "kind": "region", "id": "foot-left", "cx": 108, "cy": 284, "rx": 34, "ry": 12 },
        { "type": "ellipse", "kind": "region", "id": "foot-right", "cx": 192, "cy": 284, "rx": 34, "ry": 12 },
        { "type": "ellipse", "kind": "region", "id": "head", "cx": 150, "cy": 128, "rx": 86, "ry": 54 },
        { "type": "circle", "kind": "region", "id": "eye-left", "cx": 120, "cy": 92, "r": 25 },
        { "type": "circle", "kind": "region", "id": "eye-right", "cx": 180, "cy": 92, "r": 25 },
        { "type": "circle", "kind": "ink", "cx": 120, "cy": 94, "r": 10 },
        { "type": "circle", "kind": "ink", "cx": 180, "cy": 94, "r": 10 },
        { "type": "circle", "kind": "white", "cx": 124, "cy": 90, "r": 3.5 },
        { "type": "circle", "kind": "white", "cx": 184, "cy": 90, "r": 3.5 },
        { "type": "path", "kind": "line", "d": "M112 146 Q150 172 188 146" }
      ]
    }
  ]
}
```

The frog's eyes are 60 apart, so `eyes.scale` is 60 / 48 = 1.25.

<!-- example: coloring accessories -->
```json
{
  "$schema": "../../schemas/coloring-parts.schema.json",
  "schema": "coloring-parts/1",
  "kind": "accessory",
  "items": [
    {
      "id": "top-hat",
      "name": "Top hat",
      "say": "A tall top hat!",
      "anchor": "head",
      "shapes": [
        { "type": "rect", "kind": "region", "id": "crown", "x": -30, "y": -86, "width": 60, "height": 76, "rx": 6 },
        { "type": "rect", "kind": "region", "id": "band", "x": -30, "y": -36, "width": 60, "height": 20 },
        { "type": "rect", "kind": "region", "id": "brim", "x": -48, "y": -14, "width": 96, "height": 20, "rx": 9 }
      ]
    }
  ]
}
```

<!-- example: coloring backgrounds -->
```json
{
  "$schema": "../../schemas/coloring-parts.schema.json",
  "schema": "coloring-parts/1",
  "kind": "background",
  "items": [
    {
      "id": "park",
      "name": "Park",
      "say": "A sunny park!",
      "shapes": [
        { "type": "rect", "kind": "region", "id": "sky", "x": 0, "y": 0, "width": 600, "height": 600 },
        { "type": "polygon", "kind": "region", "id": "hill", "points": "330,450 465,295 600,450" },
        { "type": "path", "kind": "region", "id": "grass", "d": "M0 440 Q300 390 600 440 L600 600 L0 600 Z" },
        { "type": "circle", "kind": "region", "id": "sun", "cx": 515, "cy": 85, "r": 45 },
        { "type": "line", "kind": "line", "x1": 450, "y1": 85, "x2": 425, "y2": 85 },
        { "type": "line", "kind": "line", "x1": 469, "y1": 39, "x2": 451, "y2": 21 },
        { "type": "line", "kind": "line", "x1": 515, "y1": 20, "x2": 515, "y2": 0 },
        { "type": "path", "kind": "region", "id": "cloud", "d": "M70 160 A28 28 0 0 1 84 110 A40 40 0 0 1 160 100 A30 30 0 0 1 206 140 A20 20 0 0 1 196 160 Z" },
        { "type": "rect", "kind": "region", "id": "tree-trunk", "x": 52, "y": 330, "width": 36, "height": 120, "rx": 8 },
        { "type": "circle", "kind": "region", "id": "tree-top", "cx": 70, "cy": 300, "r": 58 }
      ]
    }
  ]
}
```

## 5. Robot levels (`robot-levels/1`)

Robot Puzzles teaches **sequencing** (levels 1-9) and **loops** (levels 10-15). A robot stands on
a 4 x 4 board; the child drags arrow cards (and later repeat cards) into a command strip and
presses Play; the robot runs the cards in order, one cell per arrow. The rules live only in
`js/modules/robot/logic.js` (pure functions shared by the game and the validator).

```
   THE BOARD (cells are [col, row]; [0,0] is the TOP-LEFT cell)

             col 0   col 1   col 2   col 3
   row 0      .       .       .       *        *  goal (star)
   row 1      .       #       .       .        #  obstacle (rock / bush / puddle)
   row 2      .       .       .       .        S  start
   row 3      S       .       .       .
   "up" moves toward row 0, "down" toward row 3, "left" toward col 0, "right" toward col 3.
   Arrows are absolute screen directions: the robot never turns.
```

### 5.1 File and level fields

```json
{ "schema": "robot-levels/1", "grid": { "cols": 4, "rows": 4 }, "levels": [ ... ] }
```

`grid` must be `{ "cols": 4, "rows": 4 }` (the board is designed for 4 x 4). `levels` holds
1-99 levels in play order (level N unlocks when N-1 is solved).

| Field | Required | Meaning |
|---|---|---|
| `id` | yes | Unique, stable save key (`^[a-z][a-z0-9-]{1,23}$`). Curriculum: `r01`..`r15`; generated packs use their own prefix (`g01`...). |
| `start` | yes | Robot start cell `[col, row]`. |
| `goal` | yes | Star cell `[col, row]`; entering it solves the level instantly. |
| `obstacles` | yes | `[]` or up to 8 `{ "at": [col,row], "kind": "rock" \| "bush" \| "puddle" }` (all block; the kind is only the picture). Never on start/goal, never two on one cell. |
| `cards` | yes | Palette, 1-6 unique card ids from `up down left right repeat2 repeat3` (each unlimited), at least one arrow, listed in that canonical order (warning otherwise). |
| `maxCards` | yes | Top-level slots in the strip, 1-8. A repeat block uses ONE slot whatever is inside it. Use the optimal card count or optimal + 1 (warning above optimal + 2). |
| `repeatCapacity` | no | Arrow slots inside each repeat block, 1-3 (default 2). Use 1 when repeat is introduced. |
| `repeatOptional` | no | `true` only if a level has a repeat card but is deliberately solvable without it. |
| `say` | yes | Spoken intro (the only instruction): one short sentence, <= 15 words, <= 110 chars. |
| `hint` | no | Spoken after 2 misses while sparkly dots show the reference path. |
| `solution` | yes | Reference program (below); its path is the hint, so make it the most natural one. |

### 5.2 Program format

The same format is used for `solution` and for what the child builds in the strip:

```
Program = Step[]                                  (1-8 top-level steps)
Step    = "up" | "down" | "left" | "right"         one move of one cell
        | { "repeat": 2 | 3, "do": Arrow[] }       a loop: 1..repeatCapacity arrows, run 2 or 3 times
```

`{ "repeat": 2 }` needs the `repeat2` card in the palette, `{ "repeat": 3 }` needs `repeat3`.
Repeat blocks cannot be nested. Example: `["up", { "repeat": 3, "do": ["right"] }, "down"]` =
up, right, right, right, down; `[{ "repeat": 3, "do": ["right", "up"] }]` is a staircase.

### 5.3 Rules (`simulate()` in logic.js)

1. Moves run in order; a repeat runs its body `repeat` times.
2. The run **succeeds the moment the robot enters the goal** (remaining cards are ignored).
3. A move off the board or into an obstacle is **blocked**: the robot stays put and the run stops
   on that card (outcome `edge` / `obstacle`) so the child can debug it.
4. If the cards run out first the robot is **short** of the goal.

### 5.4 Curriculum constraints (`data/robot/levels.json`)

- Exactly **15** levels with ids `r01`..`r15`, difficulty rising gently.
- **Levels 1-9 (sequencing):** no obstacles, no repeat cards. Start with one arrow and one
  direction, then two directions, then mixed.
- **Levels 10-15 (loops):** at least one obstacle and at least one repeat card each. Level 10
  introduces the repeat card (spoken intro), `repeatCapacity` 1 at first, 2 for two-arrow loops.
- **Required-loop rule:** when the palette has a repeat card, the level must be **impossible with
  arrows alone within `maxCards`** (so `maxCards` is smaller than the shortest arrow-only
  program), unless `repeatOptional` is `true`.
- Keep distractor cards to one or two; never drop the number of moves sharply from one level to
  the next.

### 5.5 What the level validator checks

`node tools/validate-levels.mjs [file] [--maps] [--no-curriculum] [--json]`:

- **errors:** schema-level structure (exact keys, types, ranges), start/goal/obstacles distinct
  and inside the grid, solution uses only palette cards, fits `maxCards` and `repeatCapacity`,
  reaches the goal with its **last** move (no wasted trailing moves), the level is solvable
  (`solve()`), the required-loop rule, and (by default) the curriculum rules above;
- **warnings:** non-canonical palette order, loose `maxCards`, sharp difficulty drops, too many
  unused palette cards, spoken lines over 15 words, `repeatOptional` / `repeatCapacity` on a
  level without a repeat card ("has no effect"), and, for loop levels, a command strip that is
  too wide for phones. Strip width is counted in card widths (arrow = 1, repeat block = 1.4 +
  `repeatCapacity`, whatever is inside it; limits `stripRefMax` / `stripWorstMax` in
  `LIMITS`, currently 7):
  - the **reference solution** wider than 7 scrolls on phones and hides part of the hint
    program: use fewer repeat blocks (e.g. two-arrow bodies) or fewer slots;
  - a **full strip** (`maxCards` slots, each a full repeat block) wider than 7 can scroll inside
    its box on small phones (360 px wide, or landscape once system bars take some height): use
    at most 2 slots, or accept it only when the level truly needs more. The shipped r12 (7.2)
    triggers this one knowingly.

`--maps` prints an ASCII map and the reference path of every level (the table's `strip` column
shows the reference / fullest strip widths); use `--no-curriculum` for packs other than the
main 15-level curriculum.

### 5.6 Minimal example

<!-- example: robot levels -->
```json
{
  "$schema": "../../schemas/robot-levels.schema.json",
  "schema": "robot-levels/1",
  "grid": { "cols": 4, "rows": 4 },
  "levels": [
    {
      "id": "g01",
      "start": [0, 3],
      "goal": [2, 3],
      "obstacles": [],
      "cards": ["right"],
      "maxCards": 2,
      "say": "Help the robot reach the star!",
      "solution": ["right", "right"]
    },
    {
      "id": "g02",
      "start": [0, 3],
      "goal": [3, 2],
      "obstacles": [{ "at": [1, 2], "kind": "rock" }],
      "cards": ["up", "right", "repeat3"],
      "maxCards": 2,
      "repeatCapacity": 1,
      "say": "The repeat card does the arrow inside it again and again!",
      "hint": "Put the right arrow inside the repeat card.",
      "solution": [{ "repeat": 3, "do": ["right"] }, "up"]
    }
  ]
}
```

`g02` needs 4 arrow moves but has only 2 slots, so the repeat card is required (and the rock
stops an "up first" program). Both examples pass the validator with no warnings.

> The app loads only `data/robot/levels.json`, whose curriculum is fixed at 15 levels. Extra
> generated packs can be validated with `--no-curriculum` today, but playing them needs a small
> app change (e.g. a list of packs) first.

## 6. Loop Machine rounds (`machine-rounds/1`)

Loop Machine is a puzzle module for ages **4-12**: a machine runs a "loop" (a repeating picture
pattern, a number rule or a word puzzle) along a conveyor belt with one mystery box `?`, and the
child taps one of 2-4 answer buttons. This section is a summary. The full spec (screens, hints,
tiers) is in `docs/ARCHITECTURE.md` ("Module spec: Loop Machine"). Every field is described for
a generator in `schemas/machine-rounds.schema.json`, and `tools/validate-machine.mjs` checks the
puzzle logic. The schema also requires US English for every word (color, favorite, mom).

```json
{ "schema": "machine-rounds/1", "sessionLength": 10, "tiers": [ ... ], "rounds": [ ... ] }
```

| Field | Meaning |
|---|---|
| `sessionLength` | Rounds per session, 3-20 (10 is the tested value). |
| `tiers` | Exactly three, in this order: `little` (1 star, ages 4-6), `big` (2 stars, 7-9), `super` (3 stars, 10-12), each `{ id, name, ages, stars, say }`. Only `name` and `say` are free text. |
| `rounds` | All puzzles of all tiers, in any order. Aim for 40+ rounds per tier (at least 3 x `sessionLength`) so sessions can avoid recently played rounds. |

| Round field | Meaning |
|---|---|
| `id` | Unique, never reused, `^[a-z0-9-]+$`, max 32. Convention `<l\|b\|s>-<pat\|cnt\|seq\|wrd\|set\|ord>-NN`, e.g. `l-pat-01`. |
| `tier`, `level` | The tier id, and difficulty 1-3 inside it (sessions ramp from 1 to 3). |
| `type` | `pattern` (picture loop with one `?`), `count` (how many `target` pictures), `sequence` (number rule with one `?`), `word` (word / letter puzzle with one `?`), `set` (pick the group that fits; each choice is a group), `order` (put word cards into a sentence). |
| `say` | The spoken question (required). For `little` it must explain the whole task, because the child cannot read. |
| `hint`, `explain` | Spoken with the hint, which comes after 2 misses or as soon as only two answers are left (a strategy, never the answer; the hint never removes an answer) / right after the correct answer (teaches the rule). |
| `show` | The belt, left to right: up to 9 tokens (12 is the hard maximum). |
| `choices`, `answer` | 2-4 different choices; `answer` equals one of them exactly (same type: `7`, not `"7"`). |
| `target` | `count` (and optionally `set`): which picture to count. |
| `rule`, `ruleLabel` | `sequence`: a machine-checked rule (`"+2"`, `"*2"`, `"squares"`, `"fibonacci"`, `"alt:+3,-1"`, ...) and a short visual label shown with the hint (`"+2"`). |
| `skill` | Short label of the skill practiced, e.g. `rhyme`, `compound`, `more`, `verbs`. |
| `words` | `order`: the sentence's word cards in the correct order (the game shuffles them). |

**Tokens** on the belt and the buttons are numbers, picture ids (`circle-red` ... `diamond-orange`
for 6 shapes x 6 colors; `apple fish flower balloon cupcake moon cloud ladybug`), the symbols
`→ + = ?`, and words or letters. The `little` tier uses **no words** (ages 4-6 cannot read yet):
only pictures, numbers and symbols.

`node tools/validate-machine.mjs [file] [--list] [--json]` (also run by `tools/validate.mjs`)
checks the structure and what a schema cannot: picture patterns really loop and no wrong choice
also completes one; count answers equal the number of `target` pictures; sequences obey their
`rule` and no wrong choice fits another simple rule; more / fewer groups have a strict winner;
compound words add up; spoken lines are short and free of symbols.

<!-- example: machine rounds -->
```json
{
  "$schema": "../../schemas/machine-rounds.schema.json",
  "schema": "machine-rounds/1",
  "sessionLength": 10,
  "tiers": [
    { "id": "little", "name": "Little", "ages": "4-6", "stars": 1, "say": "Little machine! Picture puzzles for you." },
    { "id": "big", "name": "Big", "ages": "7-9", "stars": 2, "say": "Big machine! Words and numbers." },
    { "id": "super", "name": "Super", "ages": "10-12", "stars": 3, "say": "Super machine! Tricky puzzles." }
  ],
  "rounds": [
    { "id": "l-pat-01", "tier": "little", "level": 1, "type": "pattern",
      "say": "What comes next in the loop?",
      "show": ["circle-red", "square-blue", "circle-red", "square-blue", "circle-red", "?"],
      "choices": ["square-blue", "circle-red", "star-yellow"], "answer": "square-blue",
      "hint": "Red circle, blue square, again and again!", "explain": "Red, blue, red, blue!" },
    { "id": "l-cnt-01", "tier": "little", "level": 2, "type": "count", "target": "fish",
      "say": "How many fish? Only count the fish!",
      "show": ["fish", "apple", "fish", "fish", "apple"],
      "choices": [2, 3, 5], "answer": 3,
      "hint": "Point to each fish. Skip the apples.", "explain": "Three fish!" }
  ]
}
```

A real bank needs many more rounds per tier (the validator warns below 30 per tier).

## 7. Module registry (`app-registry/1`)

`data/app.json` lists the home-screen tiles in display order. The home screen (`js/app.js`
`showHome`) shows each **ready** module as a big picture tile (2 per row in portrait, an odd last
tile spanning the row; in landscape one row for up to 4, two rows of 3 for 5 or 6, two rows of 4 for 7 or 8) and each **locked** module as a smaller
"coming soon" tile in one row underneath; each group keeps the order of the list. It is designed
for **up to 8 ready and up to 4 locked** modules (warning above that: tiles get small on phones);
at most 8 in total, and at least one must be ready (errors). (In the example below the locked
"Rocket Lab" tile is made up, to show the fields; today all 8 modules are ready.)

<!-- example: registry -->
```json
{
  "schema": "app-registry/1",
  "modules": [
    { "id": "robot", "title": "Robot Puzzles", "status": "ready",
      "entry": "js/modules/robot/robot.js", "css": "js/modules/robot/robot.css",
      "tile": { "art": "art/tiles/robot.svg", "color": "#4CC9F0" } },
    { "id": "builder", "title": "Story Maker", "status": "ready",
      "entry": "js/modules/builder/builder.js", "css": "js/modules/maker/maker.css",
      "tile": { "art": "art/tiles/maker.svg", "color": "#06D6A0" } },
    { "id": "rocket", "title": "Rocket Lab", "status": "locked",
      "lockedSay": "Rocket Lab is coming soon!",
      "tile": { "art": "art/tiles/rocket.svg", "color": "#F15BB5" } }
  ]
}
```

| Field | Required | Meaning |
|---|---|---|
| `id` | yes | Route (`#/<id>`), CSS class `mod-<id>`, storage scope `<id>.*`, folder `js/modules/<id>/`. Lowercase, max 24, unique; `settings` is reserved. Never rename. |
| `title` | yes | Name under the tile and its accessible label (max 30). |
| `status` | yes | `"ready"` (tile opens the module) or `"locked"` (grayed tile with a lock; tapping it speaks `lockedSay`). |
| `entry` | if ready | ES module whose default export implements the module contract (`docs/ARCHITECTURE.md`). `.js`. |
| `css` | no | Stylesheet loaded with the entry. `.css`. |
| `lockedSay` | no | Spoken when a locked tile is tapped (default `"<title> is coming soon!"`). |
| `tile.art` | yes | Square tile picture (`.svg` preferred, `.png`/`.webp` allowed), original art, no text. |
| `tile.color` | yes | Tile color `#RRGGBB`. |

`tools/validate.mjs` also checks that every referenced file exists, that the entry has an
`export default`, that paths are relative and inside the cached folders (`css/ js/ data/ art/
icons/`), and warns when an entry is not under `js/modules/<id>/`.

To ship a new module: create `js/modules/<id>/<id>.js` (+ `.css`), put its content in
`data/<id>/...json` with a schema in `schemas/`, set the registry entry to `"ready"` with
`entry`/`css`, then run `node tools/validate.mjs` and `node tools/precache.mjs`. If its content
has rules a schema cannot express, add a `tools/validate-<id>.mjs` and register it (and its
`data/<id>/` folder) in `RULE_VALIDATORS` and `CONTENT_PLACES` at the top of the runner in
`tools/validate.mjs` (section 12 has the pattern; sections 9, chess, 10, Puzzle Box, and 11, Loop School, are worked examples).

## 8. Story Movie (`story/1`, `story-colors/1`)

> The format is frozen as `story/1` (owner decision 2026-12-12; it was the draft `story-draft/1`).
> Before launch it gained the optional scene `props` and the prop actions `appear` / `disappear`
> (owner decision 8: props allowed); nothing else changed. Story Movie ships with six stories
> (`js/modules/story/`, tested by `npm run test:story`). Schemas: `schemas/story.schema.json`,
> `schemas/story-colors.schema.json`, and `schemas/coloring-parts.schema.json` (kind `prop`).
> Story Maker saves children's own movies in this same format (section 12.2).

A story is a short animated movie (3-5 scenes, 30-90 seconds) for ages 4-12; watching needs no
reading: a simple beginning, a small problem solved by friends, a happy ending; warm, original.
It reuses the Coloring art: each scene shows one Coloring **background** with up to three
**characters**, each a Coloring **animal** optionally wearing an **accessory** (all referenced by
id), plus up to four **props** (8.4), painted with the default colors of `data/stories/colors.json`
(8.3). When a scene opens, its `narration` lines are spoken, then the `timeline` actions play one
after another; when the timeline ends the movie moves to the next scene (a 300 ms fade; instant
with reduced motion).

File: `data/stories/stories.json` (one file holding all stories, because a static web host cannot
list a folder). Six stories at launch, one per background:

| id | title | background | plot |
|---|---|---|---|
| `kite-day` | The Stuck Kite | meadow | The wind blows Lulu the bunny's kite into a tree; Bo the bear lets her stand on his shoulders to reach it. |
| `beach-disc` | The Flying Disc | beach | Max the dog throws the flying disc into the sea; Pip the penguin swims out and brings it back. (A disc, not a ball: the beach background already has a beach ball on the sand.) |
| `moon-party` | Birthday on the Moon | space | Dot the dinosaur is alone on her birthday; Kit the cat flies in with a present and they make a cake together. |
| `sea-present` | The Heavy Box | underwater | Pip finds a box too heavy to push; Dot helps, and inside is a ball to share. |
| `snow-sled` | The Stuck Sled | snowy | Bo's new sled is stuck in deep snow; Bo and Kit push together and go sledding. |
| `rainy-farm` | The Rainy Day | farm | A rain cloud comes while Max and Lulu pick apples; Max shares his umbrella. |

**Coordinates.** Scene 600 x 600, y down (as for backgrounds). A character's `x, y` is where its
**feet** touch the ground: the bottom-center of its 300 x 300 animal box. `size` scales the box
(1 = 300 units tall; the Coloring picture uses 1.2 = 360 units; 0.5-0.7 suits two or three
characters). The Coloring picture's placement equals `{ "x": 300, "y": 570, "size": 1.2 }`.
Keep feet at y ~480-580 so characters stand on the ground, and the whole box inside the scene.

| Object | Fields |
|---|---|
| file | `schema` = `"story/1"`, `stories` (1-24) |
| story | `id`, `title` (grown-up label), `say` (spoken when its tile is tapped), `scenes` (1-8) |
| scene | `id?`, `background` (Coloring background id), `characters` (0-3), `props?` (0-4), `narration` (1-3 spoken lines), `timeline` (0-12 actions) |
| character | `id` (handle used by `who`, unique in the scene; the same id means the same animal in every scene), `animal` (id), `accessory?` (id), `x`, `y` (feet, 0..600), `size?` (0.3-1.2, default 0.6), `facing?` (`"right"` = as drawn, default; `"left"` = mirrored) |
| prop | `id` (handle used by `who`, unique in the scene among characters and props), `prop` (id in `data/stories/props.json`), `x`, `y` (its bottom-center, 0..600: about 565 on the ground, smaller in the air or a tree), `size?` (0.3-2, default 1), `hidden?` (`true` = not there until an `appear`), `behind?` (`true` = drawn behind the characters; default in front) |

| Action | Fields | Meaning |
|---|---|---|
| `enter` | `who`, `from?` (`left`/`right`, default nearer side), `duration?` (s, default 1.5) | walk in from off-stage to the character's `x, y`, then turn to its `facing`. A character with an `enter` starts off-stage; it must be its first action, at most once per scene. Characters only. |
| `move-to` | `who`, `x`, `y?` (default: same height), `duration?` (default 1.5) | a character walks to a new spot, turning toward it; a prop glides there (a ball flying, a sled sliding). A character may move up onto another (Lulu on Bo's shoulders). |
| `jump` | `who`, `times?` (1-3, default 1) | happy hop(s) in place; a prop bounces |
| `wave` | `who`, `times?` (1-3, default 2) | wave the raised paw (the animal's `arm` rig, section 4.2; a hand accessory moves with it; no rig = the body rocks). Characters only. |
| `say` | `who`, `text` (spoken line) | the character speaks (Emma's voice, a little bounce and a speech bubble); continues when speech ends. Characters only. |
| `wait` | `seconds` (0.2-5) | pause |
| `appear` / `disappear` | `who` | a prop pops in (give it `"hidden": true`) / pops out. Props only. |

A prop cannot carry or be held: to "carry" one, move the character and the prop together with
`"with": "previous"` and the same duration (Pip and the disc in `beach-disc`).

Every action may also have **`"with": "previous"`**: it starts together with the action before it
(two friends walk together; one jumps while the other talks). The group lasts as long as its
slowest action. Not on a scene's first action, never two `say` in one group, and never two walks
(`enter` / `move-to`) of the same character or prop in one group: it cannot go two ways at once
(errors; the player starts such an action as its own beat).

The narration plays **before** the timeline. A scene whose characters all `enter` would show an
empty stage while the narrator talks about them (warning): start at least one of them on stage.
And do not make a prop of something the scene's background already draws (the beach has a ball).

### 8.1 How a movie plays (js/modules/story/timeline.js)

- `compileStory(story)` turns a story into a **program** of beats: a scene beat, one beat per
  narration line, one per action (a `with` action joins the beat before it). The runner plays it
  beat by beat; every step keeps its source position, so a builder can light up the running card.
- **Timing never depends on the voice.** A line that cannot be heard (voice off, a clip that fails,
  the app hidden) still takes about the time Emma needs: `lineMs` = 600 ms + 380 ms per word,
  1.5-7 s; a line that never ends is cut after 3 x that + 4 s. A 300 ms breath follows each line.
- One Emma voice speaks narration and character lines alike (through `ctx.instruct`, so the
  top-bar caption shows the text); the speaker shows a bubble and bounces.
- Pause freezes every walk, hop and wait and stops the voice; on resume the interrupted line is
  said again. The app going to the background is a separate pause reason ("hidden"), so the play
  button cannot override it. Replay scene and next scene start that scene fresh; there is no scrubber.
- Tapping a character makes it hop and say its own line (its Coloring `say`) without touching the
  timeline; it does not talk over a line being spoken. A tapped prop hops and says its `say`.
- When the child's painted animal is in the story, its "yours" line (8.3) is said right after the
  first scene opens (`withIntro`).
- Reduced motion: no fades, walks become a move after a short beat, no hops or bounces, a wave
  just holds the paw up.

### 8.2 What the validator checks

`node tools/validate.mjs` (through `tools/validate-story.mjs`, which also runs alone) checks story
files against the schema and cross-references. **Errors**: a background, animal, accessory or prop
id that does not exist; `who` that names nothing in the same scene, or an action the thing cannot
do (a prop cannot enter, wave or say; only props appear and disappear); a prop id already used by a
character or prop of the scene; `enter` not first or twice; the `with` rules. **Warnings**:
characters, props or move-to targets that leave the scene; a character id that is a different
animal in another scene; `appear` on a prop that is already there (or `disappear` on one that is
not); spoken lines over 15 words; not 3-5 scenes; a running time (estimated with every line at its
voice-off length) outside 30-90 s. Every JSON file in `data/stories/` except `colors.json` and
`props.json` is checked as a story file, so its `"schema"` must be exactly `"story/1"` (anything
else, including the old `"story-draft/1"`, is an error).

<!-- example: story -->
```json
{
  "$schema": "../../schemas/story.schema.json",
  "schema": "story/1",
  "stories": [
    {
      "id": "picnic",
      "title": "The Picnic",
      "say": "A story about a picnic!",
      "scenes": [
        {
          "background": "meadow",
          "narration": ["One sunny day, Kit the cat went to the meadow."],
          "characters": [
            { "id": "kit", "animal": "cat", "accessory": "party-hat", "x": 200, "y": 560, "size": 0.6 },
            { "id": "bo", "animal": "bear", "x": 420, "y": 560, "size": 0.6, "facing": "left" }
          ],
          "timeline": [
            { "action": "enter", "who": "bo", "from": "right" },
            { "action": "wave", "who": "kit" },
            { "action": "say", "who": "kit", "text": "Hi, Bo! Do you want to play?" },
            { "action": "jump", "who": "bo", "times": 2, "with": "previous" },
            { "action": "move-to", "who": "kit", "x": 320 },
            { "action": "move-to", "who": "bo", "x": 470, "with": "previous" },
            { "action": "wait", "seconds": 1 }
          ]
        }
      ]
    }
  ]
}
```

### 8.3 Default colors (`data/stories/colors.json`, `story-colors/1`)

The Coloring files are white line art, so Story Movie paints them from this file. `colors` maps
part kind (`animal`, `accessory`, `background`, `prop`) -> part id -> region id -> `"#RRGGBB"`, with
the parts' own ids (a region's `id`, or its index when it has none), so a color is keyed exactly
like a saved Coloring fill. **Every** region of every animal, accessory, background and prop needs
one, and every entry must name a real part and region (both are errors; a missing region would show
in a pale fallback). `yours`
holds one fixed line per animal, e.g. `"cat": "Your cat is in the movie!"`.

**The child's own colors.** If the child's saved Coloring painting (the current picture when its
animal has color, else the kept previous one by the same rule; a picture with only the sky or the
hat colored does not count; read only) shows the same animal as a character, that character wears
the child's colors (regions the child left white keep the defaults; the accessory's colors too
when it wears the same accessory), and Emma says the `yours` line once that character is on stage
(when its scene opens, or right after it walks in).

```json
{
  "$schema": "../../schemas/story-colors.schema.json",
  "schema": "story-colors/1",
  "colors": {
    "animal": { "cat": { "tail": "#F4A259", "body": "#F4A259", "belly": "#FFE8CC" } },
    "accessory": { "balloon": { "balloon": "#FF4D4D" } },
    "background": { "meadow": { "sky": "#BDE7FF", "sun": "#FFE14D" } },
    "prop": { "ball": { "ball": "#3A7BFF", "stripe": "#FFE14D" } }
  },
  "yours": { "cat": "Your cat is in the movie!" }
}
```
(Shortened: the real file colors every region.)

### 8.4 Props (`data/stories/props.json`, `coloring-parts/1` with `kind: "prop"`)

Simple original things a plot can show: `ball`, `disc` (flying disc), `kite`, `cake` (birthday cake), `present`,
`umbrella`, `sled`, `rain-cloud`, `basket` (apple basket). Same format and style rules as the
Coloring parts (sections 4.2-4.7: `id`, `name`, `say`, `shapes`; chunky regions with ids, no
text), checked by `tools/validate-art.mjs validateProps` as part of `node tools/validate.mjs`.

- **Coordinates.** A prop is drawn around (0, 0) = the point it rests on (its bottom-center), going
  UP (y negative), in scene units at size 1: inside x -150..150, y -300..0 (warning outside).
  A ball is about 64 across, a cake about 140 wide, an umbrella about 240 tall.
- `say` is spoken when a child taps the prop in a movie (recorded by `npm run voice`).
- Its colors go in `colors.json` under `colors.prop` (8.3); region keys use the layer `prop`
  (`prop:ball:stripe`).
- Ids are save keys like all ids: never rename a published prop.

## 9. Chess lessons and puzzles (`chess-content/1`)

One file, `data/games/chess.json`, holds the chess piece lessons and the checkmate puzzles of
the Games module (ages 4-12; the full spec is `docs/ARCHITECTURE.md`, "Module spec: Games").
The JSON Schema is `schemas/chess-content.schema.json`; the rules a schema cannot express are
checked by `tools/validate-chess.mjs` (also run by `tools/validate.mjs`), which uses the game's
own pure code: `js/modules/games/chess/content.js` (the single-piece movement helper, par by
breadth-first search, puzzle checks) and `js/modules/games/chess/rules.js` (the chess rules).
The screens use the same functions (`prepareContent`), and quietly leave out an item the
validator would reject, so only ship a file that passes.

```json
{ "schema": "chess-content/1", "lessons": [ ... ], "puzzles": [ ... ] }
```

**Lessons** teach how one piece moves. The piece (always White) stands on a small board and
the child moves it to collect every star. Squares are named like chess squares on the small
board: `a1` is bottom-left, the letter is the column, the number the row (a 5x5 board uses
`a`-`e` and `1`-`5`).

| Lesson field | Meaning |
|---|---|
| `id` | Unique save key, `^[a-z][a-z0-9-]{0,31}$` (progress: `games.chess.lesson.<id>`). The shipped ids are the piece names. |
| `piece` | `rook`, `bishop`, `queen`, `king`, `knight` or `pawn`. |
| `say` | Spoken when the lesson starts: how the piece moves and what to do. |
| `hint` | Optional, spoken with the hint (after 2 misses or the Hint button) while the next square of a shortest path glows green. |
| `boards` | 1-4 boards played in a row: `{ "size": 4..8, "start": "c1", "stars": ["a3", ...], "rocks": ["b2", ...], "say": "..." }`. 1-6 stars, up to 8 rocks, all on different squares; `say` (optional) is spoken when that board starts (the first board uses the lesson's `say`). |

Movement (`pieceMoves` in content.js is the only implementation): rook straight, bishop
diagonal, queen both, sliding any distance; king one step any way; knight an L (it is the only
piece that jumps over rocks); pawn one square straight up, or two from row 2, never sideways or
back. **Rocks block**: no piece lands on one and sliders stop in front of it. **Stars are
collected by landing on them**; sliding over a star does not collect it. The validator computes
**par**, the fewest moves that collect every star, and rejects a board that cannot be solved or
needs more than 10 moves, or where some sequence of legal moves gets the piece stuck with a star
still left (a pawn that steps past a star, e.g. a two-square first step over it, can never go
back: put pawn stars where no move can skip them, or start the pawn on row 1); a lesson finished with every board in par moves earns a gold star,
otherwise silver. There is no `par` field: par always comes from the search. Start easy (two
stars, no rocks), then add a rock or a third star.

**Puzzles** are checkmate-in-one positions. The child plays White.

| Puzzle field | Meaning |
|---|---|
| `id` | Unique save key (progress: `games.chess.puzzle.<id>`). |
| `fen` | The position in FEN, White to move. The validator rejects an impossible position (not one king each, a pawn on the first or last row, Black in check, castling rights without the king and rook at home, a bad en passant square) and one where the game is already over. |
| `solution` | One move that checkmates at once, in UCI form: from square + to square, plus `q`/`r`/`b`/`n` for a promotion (`a1a8`, `c7c8q`). The engine must confirm it is legal and checkmates. Any other checkmating move also solves the puzzle; `solution` is the move the hint shows. |
| `say` | Optional intro (default "Can you checkmate the king in one move?"). |
| `hint` | Optional, spoken with the hint (the solution's piece glows, its square turns green): a strategy, never the move. |

The validator reports, per puzzle, how many moves checkmate (more than one is fine). Order the
puzzles easiest first; the lists are designed for 6 lessons and 10-12 puzzles (warnings
otherwise).

**Originality.** Design layouts and write the lines yourself. Collecting stars with a chess piece
is a common teaching idea, but do not copy another site's lesson layouts, wording or art (for
example lichess.org's lessons), and do not copy puzzle databases.

`node tools/validate-chess.mjs [file] [--json]` prints one line per lesson board (size, stars,
rocks, par and a shortest path) and per puzzle (solution, number of checkmating moves).

<!-- example: chess content -->
```json
{
  "$schema": "../../schemas/chess-content.schema.json",
  "schema": "chess-content/1",
  "lessons": [
    {
      "id": "rook",
      "piece": "rook",
      "say": "The rook slides in straight lines. Catch the stars!",
      "hint": "Rooks go up, down, left and right.",
      "boards": [
        { "size": 5, "start": "a1", "stars": ["a4", "d4"] },
        { "size": 5, "start": "e1", "stars": ["b1", "b5", "e4"], "rocks": ["c5", "d3"] }
      ]
    }
  ],
  "puzzles": [
    { "id": "mate-01", "fen": "4k3/8/4K3/8/8/8/8/R7 w - - 0 1", "solution": "a1a8", "hint": "The rook and the king work together!" }
  ]
}
```

The first rook board has par 2 (a1-a4, a4-d4); the second par 4. This example passes with only
the "designed for 6 lessons / 10-12 puzzles" count warnings.

## 10. Puzzle Box settings and pictures (`puzzles/1`)

`data/puzzles/puzzles.json` (schema `schemas/puzzles.schema.json`, validator
`tools/validate-puzzles.mjs`) holds the **settings** of the Puzzle Box module and its **curated
jigsaw pictures** (also used by sliding tiles and mazes). The puzzles themselves are generated by
code from a seed (`js/modules/puzzles/cuts.js`, `sudoku.js`, `sliding.js`, `maze.js`), so a new
puzzle never needs new content or new recordings.

**Kind blocks.** One top-level block per puzzle kind (`jigsaw`, `sudoku`, `sliding`, `maze`),
each with exactly three `tiers` in the order `little`, `big`, `super`. Every tier has:

| field | meaning |
|---|---|
| `id` | `little` / `big` / `super` (in that order) |
| `name` | shown small for grown-ups, e.g. `"Little"` (1-12 characters) |
| `stars` | 1, 2, 3 |
| `ages` | shown small for grown-ups, e.g. `"4-6"` |
| `say` | spoken when the tier is picked (spoken-text rules of section 2) |

Jigsaw tier fields: `cols`, `rows` (2-4 each: 64 px pieces must fit a 640x360 phone), `knobs`
(true = interlocking tabs on inner edges), `ghost` (`"always"` = the faint picture is on the board
from the start; `"hint"` = only under a hinted spot).

Picture sudoku: `symbols` = the pictures in order (Loop Machine picture tokens, e.g.
`"circle-red"`; a tier of size n uses the first n; pick pictures that differ in shape AND color;
each is spoken by name, "Red circle!"). Tier fields: `size` (3-6), `rules` (`"rows"`,
`"rows-cols"` or `"rows-cols-boxes"`: which lines must hold every picture once; the spoken
instruction follows it), `box` (only with boxes: `[rows, cols]` of one box, rows x cols = size),
`blanks` (`[min, max]` empty cells at the start). The generator only empties a cell while the grid
can still be finished by naked singles (some empty cell always has exactly one picture that
fits), so every grid has one answer and a hint. **The validator generates 300 grids per tier and
reports an ERROR when any falls outside `blanks`**: lower the range then (the most the generator
reaches: 3x3 rows-cols 7, 4x4 boxes 12, 6x6 with 2x3 boxes about 27 empty cells).

Sliding tiles tier fields: `size` (2-4: a 4x4 board has about 63 px tiles at 640x360, the board
exception), `moves` (`[min, max]` slides from the solved board: the puzzle is made by sliding tiles
away from the solved picture, never by shuffling, so it can always be solved; at most 6 for 2x2 and
31 for 3x3, the longest any board of that size can need; 80 at most), `numbers` (true = a small
number on each tile), `counter` (true = show how many slides so far; never a score, keep it off for
the youngest). Each puzzle's picture is one of the curated pictures, picked by its seed.

Maze tier fields: `size` (3-8 cells across and down; above 4 the cells are smaller than 64 px on a
640x360 phone, which works because the animal is dragged along the corridors, not aimed at),
`hint` (1-8: how many cells of the way a hint lights). Mazes are perfect (exactly one way between
any two cells) and go from one corner to the opposite one. The walking animal is the animal of one
of the curated pictures, with its colors.

**Pictures.** `{ "id", "say", "animal", "accessory", "background", "fills" }`: a Coloring
combination (ids from `data/coloring/*.json`; `accessory` may be null) pre-colored with `fills`
(`{ "layer:part:shape": "#RRGGBB" }`, region keys as in section 4). Color every region: big plain
or white areas make look-alike pieces (they are interchangeable in the game, but a busy picture is
more fun). Ids are save keys (`puzzles.done.jigsaw.<tier>.<id>`); `mine` is reserved for the
child's own painting, which the game adds by itself. 1-12 pictures (designed for 6).

```json
{
  "schema": "puzzles/1",
  "jigsaw": { "tiers": [
    { "id": "little", "name": "Little", "stars": 1, "ages": "4-6", "cols": 3, "rows": 2, "knobs": false, "ghost": "always", "say": "Little jigsaw! Six big pieces." },
    { "id": "big", "name": "Big", "stars": 2, "ages": "7-9", "cols": 3, "rows": 3, "knobs": true, "ghost": "hint", "say": "Big jigsaw! Nine pieces." },
    { "id": "super", "name": "Super", "stars": 3, "ages": "10-12", "cols": 4, "rows": 4, "knobs": true, "ghost": "hint", "say": "Super jigsaw! Sixteen tricky pieces." }
  ] },
  "sudoku": {
    "symbols": ["circle-red", "square-blue", "star-yellow", "heart-purple", "triangle-green", "diamond-orange"],
    "tiers": [
      { "id": "little", "name": "Little", "stars": 1, "ages": "4-6", "size": 3, "rules": "rows-cols", "blanks": [2, 4], "say": "Little grid! Three pictures." },
      { "id": "big", "name": "Big", "stars": 2, "ages": "7-9", "size": 4, "rules": "rows-cols-boxes", "box": [2, 2], "blanks": [6, 9], "say": "Big grid! Four pictures." },
      { "id": "super", "name": "Super", "stars": 3, "ages": "10-12", "size": 6, "rules": "rows-cols-boxes", "box": [2, 3], "blanks": [18, 24], "say": "Super grid! Six pictures." }
    ]
  },
  "sliding": { "tiers": [
    { "id": "little", "name": "Little", "stars": 1, "ages": "4-6", "size": 2, "moves": [3, 6], "numbers": false, "counter": false, "say": "Little slide! Three tiles." },
    { "id": "big", "name": "Big", "stars": 2, "ages": "7-9", "size": 3, "moves": [10, 16], "numbers": false, "counter": true, "say": "Big slide! Eight tiles." },
    { "id": "super", "name": "Super", "stars": 3, "ages": "10-12", "size": 4, "moves": [24, 36], "numbers": true, "counter": true, "say": "Super slide! Fifteen tiles with numbers." }
  ] },
  "maze": { "tiers": [
    { "id": "little", "name": "Little", "stars": 1, "ages": "4-6", "size": 4, "hint": 3, "say": "Little maze! A short walk." },
    { "id": "big", "name": "Big", "stars": 2, "ages": "7-9", "size": 6, "hint": 4, "say": "Big maze! A longer path." },
    { "id": "super", "name": "Super", "stars": 3, "ages": "10-12", "size": 8, "hint": 5, "say": "Super maze! Lots of twisty paths." }
  ] },
  "pictures": [
    { "id": "dog-beach", "say": "A cool puppy at the beach!", "animal": "dog", "accessory": "sunglasses", "background": "beach",
      "fills": { "animal:dog:body": "#FFCFA8", "bg:beach:sea": "#3A7BFF" } }
  ]
}
```

**What the validator checks.** ERRORS: tier fields and order, `cols` / `rows` / `size` limits, a
`box` that does not multiply to `size`, symbols that are not picture tokens or repeat, a `blanks`
range the generator cannot reach (and any generated grid that is not unique or not
singles-solvable), jigsaw tabs that do not meet a hole, a sliding `moves` range above what the
board size can need (and any generated board outside it, already solved or unsolvable), a maze
`size` / `hint` out of range (and any generated maze that is not perfect or has no way to the
treat), picture ids or `fills` keys that are not in the Coloring art, spoken lines over 110
characters. WARNINGS: spoken lines over 15 words, a tier smaller than the one before it, more than
a third of a picture's regions white, fewer than 3 pictures. The game also skips a broken kind
block or picture at runtime (console warning), never showing it half-broken.

**Adding a kind**: add its block here and in the schema (`properties`), a
`check<Kind>Tier` in `js/modules/puzzles/content.js`, its checks in `tools/validate-puzzles.mjs`
and `tools/test-puzzles.mjs`. The `say` of every block with `tiers` is collected by
`tools/voice-lines.mjs` and checked by `tools/validate.mjs` automatically. The code side is in
docs/ARCHITECTURE.md, "Module spec: Puzzle Box".

## 11. Loop School (`school-index/1`, `school-pictures/1`, `school-skills/1`)

Loop School (module id `school`, spoken "Loop School!") is short skill practice. **v1 is Math
only, ages 4-7**, in two bands that are both picture-and-voice only: every instruction is spoken
by the recorded voice, numbers are shown as numerals plus objects, every answer is a tap on one
of 2-4 big cards (never a number pad, never typing). Math questions are **generated by code from
a seed** (`js/modules/school/generators.js`), so the files hold only settings, pictures and the
order of the skills: a new question never needs new content or a new recording. Skills come from
public early-math standards (Common Core K-1 style: counting and cardinality, comparing, adding
and taking away within 5 and 10, making ten, teen numbers as ten and ones, naming shapes, counting
on, a first number line) plus picture patterns (common in state pre-K standards). The number line
is an informal K-1 number-order extension (tagged only `1.NBT.A.1`; number lines proper are a
grade 2 standard, so no grade 2 code is cited). Standard codes are optional tags for grown-ups;
use K-1 codes only, and never another product's skill names or lists. Open item: the
name "Loop School" has not been checked in the USPTO trademark search yet.

Three formats, all in `data/school/` and checked together by `tools/validate-school.mjs` (three
entries in `RULE_VALIDATORS`, each loading its sibling files for the cross-file checks):

| file | format | holds |
|---|---|---|
| `data/school/index.json` | `school-index/1` | the jar, the bands, the subjects and their files |
| `data/school/pictures.json` | `school-pictures/1` | the picture bank: counters and shapes, with spoken names |
| `data/school/math.json` | `school-skills/1` | one subject's skills (one such file per subject) |

### 11.1 Index (`school-index/1`)

```json
{
  "schema": "school-index/1",
  "jar": { "steps": [4, 7, 10], "daily": 6 },
  "bands": [
    { "id": "seed", "name": "Seed", "grades": "Pre-K and K", "ages": "4-5", "leaves": 1, "visit": 5, "say": "Seed! For little learners." },
    { "id": "sprout", "name": "Sprout", "grades": "K and grade 1", "ages": "6-7", "leaves": 2, "visit": 6, "say": "Sprout! For growing learners." }
  ],
  "subjects": [
    { "id": "math", "name": "Math", "status": "ready", "file": "data/school/math.json", "say": "Math!" }
  ]
}
```

| field | meaning |
|---|---|
| `jar.steps` | 1-3 growing marble counts that end each difficulty step; the last is the jar size (at most 20). With `[4, 7, 10]` step 1 fills the jar to 4, step 2 to 7, step 3 to 10. Every skill has exactly this many `steps`. |
| `jar.daily` | the most marbles one skill can earn per day (a first-try answer past it shows a "tomorrow" marble outline), or `null` for no limit |
| `bands[]` | youngest first; `leaves` = 1, 2, ... (the band's plant picture, how a child picks it); `name`, `grades`, `ages` are small text for grown-ups; `visit` = questions per visit (3-10); `say` spoken when picked |
| `subjects[]` | `status` `"ready"` (shown) or `"hidden"` (**not shown at all**, never a locked tile); `file` = its `school-skills/1` file in `data/school/`; `say` spoken when picked |

**The jar** (`js/modules/school/progress.js`): one per skill, saved as `school.s.<subject>.<skill>`.
It only ever fills (there is no score and no number out of 100): a right answer on the **first
try** adds one marble; an answer found after a miss or the hint adds nothing and takes nothing
away. On a **2-card** question (a guess is right half the time) a first-try answer adds a marble
only when the answer before it on that skill was also right on the first try, so a child tapping
at random earns about half as often while a child who knows it barely notices. Reaching a step's
count moves the skill up a step; a full jar on the last step is mastered (a sticker). After two
questions in a row that needed the hint, the next question is made one step easier (the jar is not
touched). The jar is drawn as marbles per step (`jarView`). If a content update makes the jar
smaller, saved marbles above the new top are clamped to it (a full jar stays full), never wiped.

**Adding a subject later**: write `data/school/<subject>.json` (`school-skills/1`, a new
generator or a written-question kind in the code first), add it to `subjects` as `"hidden"`, and
switch it to `"ready"` when it is done. The validator and the smoke tests read the subject list
from `index.json`: `tools/validate.mjs` counts every ready subject's file as loaded (a hidden one
gets the "checked but not used" warning, which is true for it), and the smoke test's layout sweep
visits every ready subject's skills. ARCHITECTURE.md (Loop School, "Hidden subjects and adding
one") has the whole checklist.

### 11.2 Pictures (`school-pictures/1`)

```json
{ "schema": "school-pictures/1", "items": [
  { "id": "apple", "kind": "counter", "name": "apple", "plural": "apples", "token": "apple" },
  { "id": "triangle", "kind": "shape", "name": "triangle", "fact": "A triangle has three sides and three corners!",
    "shapes": [ { "type": "polygon", "points": [[50, 12], [90, 84], [10, 84]], "fill": "#2DBE60" } ] }
] }
```

- `kind`: `counter` (a thing to count; needs `plural`, so "How many apples?" / "How many fish?") or
  `shape` (a shape to name: "Which one is a triangle?").
- `name` / `plural`: the **spoken** names, lowercase plain words. They are separate from the `id`
  on purpose: an id such as `red-apple` is never read out. Lines built from them: "Apple!",
  "apple,", "or apple?", "How many apples?", "Which one is a triangle?".
- Drawing: **either** `token` (a Loop Machine picture token, `js/modules/machine/tokens.js`) **or**
  `shapes`: 1-12 primitives in a 100 x 100 box (`circle` cx cy r, `ellipse` cx cy rx ry, `rect`
  x y width height rx, `polygon` points), `fill` `#RRGGBB`, drawn back to front with the app's
  dark outline by `js/modules/school/pictures.js` (which coerces numbers and checks colors, so
  content cannot inject markup). Original art only, no text.
- `fact`: optional spoken line, the hint of a shape question (after two misses) and said again once
  it is answered. Write it so it fits that shape alone ("A circle is round. It has no corners!").

### 11.3 Skills (`school-skills/1`)

```json
{ "schema": "school-skills/1", "subject": "math", "skills": [
  { "id": "add-5", "band": "seed", "name": "Add within 5", "standards": ["K.OA.A.1", "K.OA.A.5"],
    "say": "Let's put two groups together!", "gen": "add",
    "objects": ["apple", "fish", "flower", "balloon", "cupcake", "ladybug"],
    "steps": [ { "range": [2, 3], "choices": 2 }, { "range": [2, 4], "choices": 3 }, { "range": [2, 5], "choices": 3 } ] }
] }
```

Skills are listed in skill-map order (grouped by `band` on screen). `id` is a save key; `name` is
for grown-ups; `say` is the spoken intro; `objects` (count, more, pattern, add, sub) are counter
picture ids; `steps` = one settings object per jar step, easiest first; `choices` = 2-4 answer
cards. The generators (`gen`) and their step keys:

| gen | the child sees and hears | answers by | step keys |
|---|---|---|---|
| `count` | a group of one picture; "How many apples?" | number card (objects can be tapped to count aloud) | `range` objects 1-20, `choices`, `layout` `rows` / `frame` (ten-frame, at most 10) / `scatter` |
| `more` | two groups of the same picture; "Which group has more?" / "...fewer?" | group card (2) | `range` per group 1-10, `choices` 2, `ask` `more` / `fewer`, `minDiff` |
| `shapes` | 2-4 shapes, recolored on every step (a color is never the cue); "Which one is a triangle?" | picture card | `shapes` (shape picture ids), `choices`, `turn` (cards also turned) |
| `pattern` | two full repeats of AB / AAB / ABB / ABC pictures and a "?"; "What comes next in the pattern?" | picture card | `units`, `choices` 2-3 |
| `sequence` | four numbers in a row, one is "?"; "What number comes next?" / "...before?" / "...is missing?", then the row read aloud ("blank, fifteen, sixteen, seventeen,") | number card | `range` 0-20 (4 or more wide), `ask` `next` / `before` / `missing`, `choices` |
| `add` | two groups; "How many in all?"; then "Two and three make five!" | number card | `range` of sums 2-20 (each group 1 or more), `choices` |
| `sub` | a group, some go away; "How many are left?"; then "Seven take away three is four!" | number card | `range` of starting numbers 2-20, `zero` (allow none left), `choices` |
| `maketen` | a ten-frame with some dots; "How many more make ten?" | number card | `range` filled spots 1-9, `choices` |
| `compare` | 2 numbers: "Which number is bigger?" / "...smaller?"; 3-4: "...the biggest?" / "...the smallest?" | number card | `range` 0-20, `choices`, `ask`, `spread` (biggest minus smallest shown) |
| `numberline` | a line 0-10 or 0-20 labeled at the ends (and the middle with `mid`) with 3-4 big markers; "Where does seven go?" | marker | `to` 10 / 20, `range` of targets (labeled spots are never asked), `gap`, `mid`, `choices` 3-4 |
| `tens` | ten-bars and single cubes (10-20); "How many cubes in all?" | number card | `range` within 10-20, `choices` |

**Why the number line has only 3-4 markers**: a tap target per number cannot fit (21 ticks x 64
px is far wider than a phone). The line's length comes from one formula, `lineLength(w, to)` in
`generators.js`, which the scene draws with and the validator proves with: on the narrowest phone
covered (320 px wide, a 304 px scene) the line is 272 px for 0-10 and 266 px for 0-20, and markers
`gap` numbers apart must be at least 64 px apart there: `gap` >= 3 for 0-10, >= 5 for 0-20 (an
ERROR otherwise). Wrong markers are on a lattice around the answer, so any two are `gap` apart, and
**never on a labeled spot** (0, the middle, the end): a marker over a printed number would let the
child rule it out, leaving the answer as the only bare marker. When the labels leave the lattice
short (0-20 with a middle label: "five" has only 15), the closest unlabeled spots `gap` apart are
used instead (five: 11 and 16). Since 0 and `to` are always labeled, no marker sits on an end,
which is what lets the line use nearly the whole width.

**Every number is a word.** All numbers stay within 0-20 and every spoken line writes them as US
English words ("fourteen", never "14"): the number bank is the clips "Seven!", "seven," and "or
seven?" for 0-20, and every fact line of every case ("Ten and four make fourteen!") is a fixed,
enumerated clip. A digit in a Loop School spoken line is an ERROR.

**The miss ladder** (never a failure screen; `missResponse` in `js/modules/school/engine.js`): the
1st miss says a gentle try-again line ("Almost! Try another one.") and grays the tapped card out
(it stays visible); the 2nd miss, or a miss that leaves only the answer (so the 1st miss of any
2-card question), shows the way: the generator's hint (`cue`: count along, match the groups up,
count the empty spots, the jumps on the line, ...) with its spoken line, and the voice models it
with fixed clips ("Let's count them all together!" then "One! Two! Three!"; "Say the pattern with
me!" then "apple, fish, apple, fish,"; "Count up, one at a time!" then the row counted up; a shape's
own fact, "A circle is round. It has no corners!", while the cards' sides and corners pulse); then
the answer glows and "Tap the glowing one!". Every question ends with the child finding the answer.

**What the validator checks.** ERRORS: everything the screens would skip (fields, ids, a band,
picture or subject file that does not resolve, a counter used as a shape or the reverse, a step
key another generator owns, a step count different from `jar.steps`), number-line markers closer
than a tap target (on a 320 px phone) or on a labeled spot, a step with more than 5,000 questions, and the **distractor proof**: every
case of every step (every question the step can ask, enumerated) must have enough plausible wrong
answers for its `choices`, so every seed works, not only the ones tried. Then it makes 200
questions per step and checks each: 2-4 distinct choices, exactly one right, the answer worked out
again from the scene by a different route, numbers in 0-20, every line it says in the fixed line
list. Spoken lines over 110 characters, a digit, markup or emoji, and (stricter than elsewhere) any
scolding word are ERRORS. WARNINGS: lines over 15 words, malformed standard codes, a ready
subject with fewer than 3 skills in a band, a picture no skill uses, a step with one question.
The screens skip a broken skill or picture at runtime (console warning).

## 12. Story Maker (`maker-lines/1`, saved movies)

Story Maker (it takes over the home tile with id `builder`; code in `js/modules/maker/`) lets a
child make their own Story Movie: pick a place and up to 3 animals (each with an optional thing to
wear), then build each scene as one strip of big action cards (walk to a spot, jump, wave, wait,
say, and a repeat card that runs the cards inside it 2 or 3 times, exactly like Robot Puzzles).
Children never type: a **say** card picks one line from a fixed menu of pre-recorded lines. The
only content file is that menu; the movies themselves are saved on the device.

### 12.1 The say lines (`data/maker/lines.json`, `maker-lines/1`)

<!-- example: maker lines -->
```json
{
  "$schema": "../../schemas/maker-lines.schema.json",
  "schema": "maker-lines/1",
  "movie": "My very own movie!",
  "openers": ["Once upon a time!", "Then they went to a new place!", "And then, one more place!"],
  "lines": [
    { "id": "hello", "text": "Hello, friend!", "icon": "wave" },
    { "id": "lets-play", "text": "Let's play together!", "icon": "ball" },
    { "id": "yay", "text": "Yay! Hooray!", "icon": "star" },
    { "id": "help-me", "text": "Can you help me?", "icon": "question" },
    { "id": "yummy", "text": "Yummy, yummy!", "icon": "food" },
    { "id": "sleepy", "text": "I am sleepy. Good night!", "icon": "moon" }
  ]
}
```

| field | meaning |
|---|---|
| `movie` | spoken when the child taps one of their saved movies (it becomes the story's `say`) |
| `openers` | exactly 3 different narrator lines: the one narration line of scene 1, 2 and 3 of every child's movie |
| `lines` | the say menu in menu order, designed for about 30 (24-36; 6-40 allowed) |
| `lines[].id` | the **save key** a saved movie uses for the line (`^[a-z0-9][a-z0-9-]*$`, max 24, unique): never rename, reuse or delete one; add new lines with new ids. A saved say card whose line is gone is dropped on load |
| `lines[].text` | the spoken line: at most **8 words** and 60 characters (stricter than other content: small children pick these), ends with `.`, `!` or `?`, no `< > { }` or emoji, never scolding, US English, unique |
| `lines[].icon` | the picture on the line's menu tile and on the say card: `wave` (greetings, goodbyes), `smile` (happy), `heart` (kind words), `question` (asking), `star` (wow, well done), `food`, `ball` (playing), `moon` (sleepy), `music` (singing, dancing), `sun` (morning) |

Checked by `tools/validate-maker.mjs` (part of `node tools/validate.mjs`), which runs the app's own
`checkLines()` from `js/modules/maker/lines.js`; at runtime `prepareLines()` skips a bad line (console
warning) and falls back to built-in texts for a bad `movie` / opener. Every text is collected by
`tools/voice-lines.mjs`, so `npm run voice` records it.

### 12.2 Saved movies (device only, never a content file)

Up to **6** movies per device, in `ctx.store` key `movies` (scope `builder`, the module id: `builder.movies`), newest
first. No sharing, export or network. Each record:

```json
{ "v": 1, "id": "m-mf3k2q-0a1b", "created": 1765584000000, "updated": 1765584000000,
  "doc": { "schema": "story/1", "stories": [ { "id": "m-mf3k2q-0a1b", "title": "My movie", "say": "My very own movie!", "scenes": [ ... ] } ] },
  "maker": { "cast": [ { "id": "a1", "animal": "cat", "accessory": "party-hat" } ],
             "scenes": [ { "background": "meadow", "cards": [
               { "kind": "walk", "who": "a1", "x": 420, "y": 560 },
               { "kind": "repeat", "times": 2, "body": [ { "kind": "jump", "who": "a1" }, { "kind": "say", "who": "a1", "line": "yay", "together": true } ] } ] } ] } }
```

- **`doc` is a plain `story/1` file** (section 8) and plays in the Story Movie player unchanged. It is
  rebuilt from `maker` on every save (`js/modules/maker/convert.js toStory`): one scene per maker
  scene, the cast standing side by side (1 animal: size 0.75; 2: 0.65; 3: 0.55), the scene's opener
  as narration, and the strip unrolled into the timeline (walk = `move-to`, jump, wave (2 waves),
  say = the line's text, wait = 1 s; a repeat card = its inner cards `times` times;
  `"together": true` = `"with": "previous"`). It contains nothing editor-only, so it passes the same
  JSON Schema and the same rules as the shipped stories (only the "3-5 scenes" and "30-90 s"
  warnings are expected: a child's movie may be one card long).
- **`maker` is the editor data** that `story/1` cannot hold: the cards as the child placed them
  (repeat cards, their order). Card kinds: `walk` (`who`, `x`, `y`: a spot on the 600 x 600 stage,
  kept on the ground band y 440-585 and inside the scene), `jump`, `wave`, `say` (`who`, `line`: a
  `lines[].id`), `wait`, `repeat` (`times` 2 or 3, `body`: 0-3 cards, never a repeat). `who` is a
  cast id `a1`-`a3`; `together` is optional.
- **Limits**: 1-3 animals (the same in every scene), 1-3 scenes, per scene at most 12 cards (a repeat
  card and every card inside it count one each) **and** at most 12 actions once the repeats are
  unrolled (story/1 allows 12 per scene), 3 cards inside a repeat, 6 movies.
- **Together rules** (so the document always passes the `with` rules of section 8): never on a
  scene's first action; dropped when it would make two lines at once or one animal walk two ways
  at once; on the first card inside a repeat it applies to the first time round only.
- **Validated on save and on load** with the story validator itself (`js/modules/story/rules.js
  validateStories`, the function `tools/validate-story.mjs` runs on the shipped stories). On load
  `maker` is cleaned card by card (unknown animals, accessories, places, lines and cards, repeats
  inside repeats, bad counts and spots, anything over a limit are dropped or fixed); if it is
  unusable the movie is rebuilt from `doc` (repeats come back unrolled); if both are unusable, or a
  scene still fails the validator, that movie or scene is dropped. Nothing ever crashes the screen.

`npm run test:maker` (`tools/test-maker.mjs`) checks all of this, including that every document the
model produces passes the schema and the validator, and that saves survive random corruption.

## 12a. Loop Band (`music-band/1`, saved songs)

**File:** `data/music/band.json` (exactly one). **Schema:** `schemas/music-band.schema.json`.
**Rules:** `tools/validate-music.mjs` = `checkBand` in `js/modules/music/model.js` (the app uses the
same rules; a file that fails them is replaced by built-in instruments, so the game still works).

```json
{
  "schema": "music-band/1",
  "instruments": [
    { "id": "drum",  "name": "Drum",  "color": "#FF6B6B", "presets": [[1,0,0,0,1,0,0,0], [1,0,1,0,1,0,1,0]] },
    { "id": "clap",  "name": "Clap",  "color": "#FFD166", "presets": [[0,0,1,0,0,0,1,0], [0,1,0,1,0,1,0,1]] },
    { "id": "bass",  "name": "Bass",  "color": "#4CC9F0", "presets": [[1,0,0,1,0,0,4,0], [5,0,4,0,3,0,1,0]] },
    { "id": "bells", "name": "Bells", "color": "#B58CF5", "presets": [[3,0,4,0,5,0,4,0], [5,4,3,0,2,0,1,0]] }
  ]
}
```

- `instruments`: exactly **drum, clap, bass, bells, in this order** (each has its own synthesized
  sound in `synth.js`; a new instrument needs code, not just data).
- `name` (1-12 characters) is a label for grown-ups; children never need to read it. `color` is
  `#RRGGBB` (the tile, the dots and the hit pads).
- `presets` (2-12 per instrument, all different, none silent): the ready-made patterns the dice
  picks from; a new song starts with one of each. Each is **8 steps**. Drum and clap: `0` = rest,
  `1` = hit. Bass and bells: `0` = rest, `1`-`5` = the notes C D E G A (a pentatonic scale, so any
  notes go together). A notes pattern with more than 6 notes is a warning (busy).
- Good presets: put the drum on beats 1 and 5 (steps 1 and 5), claps between; start the bass on
  `1` (C) and use `4` (G) as its other main note; keep bells to 3-5 notes with rests between.
- The spoken lines are in the code (`SAY` in `js/modules/music/music.js`), not in this file.

**Saved songs** (`ctx.store` `music.songs`, per player, newest first, at most 6):
`{ "v": 1, "id": "s-…", "created": ms, "updated": ms, "tempo": "slow" | "medium" | "fast",
"layers": { "drum": { "on": true, "steps": [8 values] }, "clap": {…}, "bass": {…}, "bells": {…} } }`.
Every read repairs a broken save (see "Module spec: Loop Band" in ARCHITECTURE.md).

## 13. How to add new content safely

1. **Generate or edit.** Start from the schema (`schemas/*.schema.json`: every field has a
   description) and this document. Append new items with **new ids**; never rename, reuse or
   delete published ids (they are save keys). Keep the counts the screens are designed for
   (6 parts per coloring file, 15 curriculum levels, up to 8 ready + 4 locked home tiles; Story Movie: 3-5 scenes, 30-90 s).
2. **Validate.** `node tools/validate.mjs` (everything) or the specific validator. Fix every
   `ERROR`; read every `WARNING`. For a generator loop use `--json` and feed the messages back.
   Validate a folder of generated content without touching the app:
   `node tools/validate.mjs --root path/to/copy-of-app`,
   `node tools/validate-art.mjs path/to/folder`,
   `node tools/validate-levels.mjs pack.json --no-curriculum`,
   `node tools/validate-machine.mjs bank.json`,
   `node tools/validate-chess.mjs chess.json`,
   `node tools/validate-puzzles.mjs puzzles.json`,
   `node tools/validate-school.mjs --root path/to/copy-of-app` (Loop School reads its three files together).
3. **Look at it.** Art: `node tools/render-coloring.mjs --sheet combos` (writes
   `coloring-combos.png` to your temp folder and prints the path; never put previews in the app folder)
   (also `animals` with anchor markers, `accessories`, `backgrounds` with the stage box, `scene`,
   `print`). It always renders the `data/coloring/` of the app copy it belongs to and has no
   folder option, so to look at generated parts, put them into `data/coloring/` of a working
   copy of the app and run **that copy's** script:
   `node path/to/copy-of-app/tools/render-coloring.mjs --sheet combos`.
   Levels: `node tools/validate-levels.mjs --maps`. Loop Machine: `node tools/validate-machine.mjs
   --list` (one line per round, for proofreading). Check that it is friendly, readable, original
   and suitable for the ages it targets.
4. **Record the new lines.** Everything the app says is pre-recorded (`audio/emma/`, see the
   README "Voice" section). New or changed `say` / `hint` / `explain` / word / choice text needs
   `npm run voice`, which records only what is new. Until then those lines are spoken by the
   device's own voice, so generated content works right away, just in a different voice.
   `node tools/validate.mjs` (section "Recorded voice") and `npm run voice:check` list them.
5. **Refresh the offline cache.** `node tools/precache.mjs` rewrites the service worker's file
   list and version so installed apps pick up the change (`--check` exits 1 if it is stale; run
   it before every deploy). Run it before testing locally too: the service worker also serves
   the cached copy on `localhost`, so without it a reload still shows the old content.
6. **Test.** Run the automated smoke test if the repo has one (`npm test` runs
   `tools/smoke-test.mjs`), then play it: phone and tablet, portrait and landscape, with sound
   on (every new spoken line), and print a coloring page.
7. **Deploy.** Commit and push; GitHub Pages serves the new files. Installed apps update the
   next time they start.

**Generator checklist** (put this in the prompt):

- Output only JSON matching the schema; first key `"schema"`; no comments, no extra keys.
- Coordinates in the right space (section 3); y grows down; numbers, not strings.
- Coloring: every fillable area is a closed `region` with an `id`; chunky shapes (>= ~22 units);
  `line` for details; `ink` pupils + `white` shine; no text; original designs; accessories at the
  reference size around (0,0); animals inside 0..300 with all four anchors.
- Levels: 4 x 4, `solution` reaches the goal on its last move, only palette cards, `maxCards`
  = optimal (+1), loop levels impossible without the repeat card.
- Loop Machine: exactly one defensible answer among the choices, plausible distractors, no
  words in the `little` tier, ids never reused.
- Chess: one White piece per lesson board, every star reachable (par <= 10); puzzles White to
  move with a `solution` that checkmates at once; original layouts, ids never reused.
- Loop School: settings only (questions are generated); every step's keys from the table in
  section 11.3; numbers within 0-20 and written as words in spoken lines; spoken picture names
  separate from ids; skills from public standards, never another product's skill names or lists.
- Spoken lines: one short, warm sentence, <= 15 simple words, never over 110 characters; no
  symbols, emoji or markup; never scold.
- US English spelling and words everywhere (color, gray, center, favorite, mom).
- Then run the validators; regenerate with the `ERROR` lines until there are none.

## 14. Tools

| Command | What it does |
|---|---|
| `node tools/validate.mjs [--root DIR] [--quiet] [--json]` | All checks (the sections of its output: data files, registry, robot levels, Loop Machine rounds, chess lessons and puzzles, Puzzle Box, Loop School index / pictures / skills, coloring art, stories, schemas, offline cache, spoken text, recorded voice). Each section runs on its own, so one crash cannot hide the rest. Exit 1 on any error. |
| `node tools/validate-art.mjs [folder] [--animals f] [--accessories f] [--backgrounds f] [--json] [--quiet]` | Coloring art (section 4.8). Prints a per-part summary: shapes, regions, lines, inks, whites and bounding box. |
| `node tools/validate-levels.mjs [file] [--maps] [--no-curriculum] [--json]` | Robot levels (section 5.5). |
| `node tools/validate-machine.mjs [file] [--list] [--json]` | Loop Machine rounds (section 6). |
| `node tools/validate-chess.mjs [file] [--json]` | Chess lessons and puzzles (section 9): par of every lesson board, checkmating moves of every puzzle. |
| `node tools/validate-puzzles.mjs [file] [--json]` | Puzzle Box settings and pictures (section 10): tier rules, 300 generated grids per sudoku tier (blanks range, singles-solvable, unique), jigsaw tabs, 200 sliding boards per tier (moves range, solvable), 300 mazes per tier (perfect, start reaches goal), picture ids and fill regions. |
| `node tools/validate-school.mjs [--root DIR] [--seeds N] [--json]` | Loop School (section 11): index, pictures and every subject file together; per skill the questions each step can ask, the distractor proof over every case, N generated questions per step (default 200). |
| `node tools/render-coloring.mjs --sheet <animals\|accessories\|combos\|backgrounds\|scene\|print> [--out f.png]` | Renders this app copy's `data/coloring` with the real renderer for visual review (no folder option; see section 13 step 3). Without `--out` it writes `coloring-<sheet>.png` to the temp folder and prints the path; an `--out` path is relative to where you run it, so keep it outside the app folder (everything there gets uploaded). |
| `node tools/validate-maker.mjs [file]` | Story Maker say lines (section 12.1). |
| `node tools/validate-music.mjs [file]` | Loop Band instruments and patterns (section 12a). |
| `node tools/precache.mjs [--check\|--list]` | Updates / checks the service worker's precache list. |

Reusable from other Node scripts (all pure, no side effects on import):

```js
import { validateArt } from './tools/validate-art.mjs';       // ({ animals, accessories, backgrounds }) -> { errors, warnings, rows, combos }
import { validateLevels } from './tools/validate-levels.mjs'; // (doc, { curriculum }) -> { errors, warnings, rows }
import { validateMachine } from './tools/validate-machine.mjs'; // (doc) -> { errors, warnings, rows, counts }
import { validateChess } from './tools/validate-chess.mjs';     // (doc) -> { errors, warnings, rows }
import { validateSchoolSkills } from './tools/validate-school.mjs'; // (doc, { root, file }) -> { errors, warnings, rows }; also validateSchoolIndex, validateSchoolPictures
import { runAll, checkSchema } from './tools/validate.mjs';    // runAll({ root }) -> { ok, errors, warnings, sections }
```
