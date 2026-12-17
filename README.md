# Little Loops

Playful coding and thinking games for kids. Little ones (4–7) need no reading: every
instruction is spoken aloud, everything is tap or drag, and mistakes just get a gentle
"try again" and a hint. Loop Machine stretches up to age 12 with harder tiers.

- **Robot Puzzles**: drag arrow cards into a command strip, press Play, and guide the robot to
  the star. 15 levels. Levels 1–9 teach sequencing; 10–15 add obstacles and **repeat ×2 / ×3**
  cards (loops). When the robot goes wrong it stops right there so the child can debug, and a
  hint path appears after 2 misses.
- **Coloring**: build a picture from 6 animals × 6 accessories × 6 backgrounds (216
  combinations), then tap-to-fill with 12 colors and undo. **Print** (behind the parent gate)
  makes a clean full-page outline for paper coloring.
- **Loop Machine** (ages 4–12): a machine runs a "loop" (a pattern, number rule or word puzzle)
  and the child picks what goes in the **?** box. Three machines: Little ★ (4–6, no
  reading), Big ★★ (7–9), Super ★★★ (10–12, actually tricky: square numbers, Fibonacci,
  analogies, homophones, sentence building). 146 puzzles; 10-round sessions with gold and
  silver stars.
- **Games** (ages 4–12): a game picker. **Checkers** (American rules: forced jumps,
  multi-jumps, kings) against four robots picked by size and stars (Sleepy ★, Playful ★★,
  Clever ★★★, Brainy ★★★★), or **Play a friend** on one device. Legal moves glow, everything is
  spoken, Undo and Hint are always there, and the game is saved after every move. The two easy
  robots never finish a win (they offer a do-over); the harder ones may win, with a kind "Good
  game!" card. **Chess** (full rules: castling, en passant, promotion with a 4-piece picker,
  check, checkmate, automatic draws) against the same four robots or a friend, plus six piece
  lessons (collect the stars on small boards) and twelve checkmate-in-one puzzles, with gold and
  silver stars.
- **Puzzle Box** (ages 4–12): puzzles in three sizes each (Little ★, Big ★★, Super ★★★).
  **Jigsaw** of six pre-colored Coloring pictures or the child's **own painting** (6, 9 or 16
  pieces; drag or tap; look-alike pieces fit either spot) and **Picture sudoku** (3×3, 4×4 and 6×6
  grids of shapes, no reading; every grid has one answer and an "only one picture fits here"
  hint), **Sliding tiles** (2×2, 3×3 and 4×4 boards of the same pictures, always solvable; the
  hint shows the next good slide) and **Mazes** (4×4, 6×6 and 8×8; drag an animal along the
  corridors or tap the next spot to reach a treat; bumping a wall twice lights the way).
  Every puzzle is generated, so there is always a new one; an unfinished one is saved.
- **Loop School** (ages 4–7): short math practice, all picture and voice, no reading and no
  number pad. Two levels (Seed and Sprout) with 13 skills: counting, more or fewer, shapes,
  patterns, adding and taking away, making ten, comparing numbers, the number line, tens and
  ones. Every question is spoken; the child taps objects to count aloud and taps an answer card.
  A miss gets a gentle retry, a second miss a hint that shows the way. First-try answers fill a
  marble jar, step by step, with a sticker when it is full (no scores).
- **Story Movie** (ages 4-12, no reading needed): six short animated movies with the Coloring
  animals, one per Coloring background, each a small problem friends solve together. Emma
  narrates and speaks for the characters; tap a character to make it hop and talk. Play / pause,
  replay a scene, skip to the next. If the child painted an animal in Coloring, it shows up in
  its own colors ("Your cat is in the movie!"). A star marks movies watched to the end.
- **Story Maker** (ages 4-12, no reading needed): make your own movie. Pick a place and up to 3
  animals (each with something to wear), then put big action cards in a strip: walk, jump, wave,
  say (a menu of recorded lines), wait, repeat. Play it, or Step one card at a time; the running
  card lights up. Up to 3 scenes per movie and 6 saved movies on the device; deleting one needs a
  grown-up. Nothing is shared or sent anywhere.
- **Loop Band** (ages 4-12, no reading needed): make a music loop. Four instruments (drum, clap,
  bass, bells), each an 8-step pattern that repeats. Tap an instrument to add it to the band (or
  take it out), roll the dice for a new ready-made pattern, or open its 8 step pads and make your
  own (a bell or bass pad goes one note higher with each tap). Play / Stop, three speeds, and a beat
  light that runs along the steps. It is built so it **always sounds like music**: every note is
  from one five-note (pentatonic) scale, every sound lands on the beat grid, and the volumes are
  balanced with a limiter. Up to 6 saved songs; deleting one needs a grown-up. All sounds are
  made by the app itself (no sound files).
- **Players** (optional): a grown-up can add up to 4 players in settings, each an animal face.
  The app then asks "Who is playing?" at the start and keeps each child's progress apart (stars,
  pictures, movies, songs). Grown-up settings are shared. With one player (the default) nothing
  changes.

**Privacy:** no accounts, no ads, no analytics, and the app itself makes no network calls. A
Content-Security-Policy blocks anything off-site. Progress is saved only in the device's
browser storage (one slot per player). A grown-up can **save a backup file** of every player's
progress and the settings, and restore it on this or another device; the file is made and read
on the device and never uploaded. After the first visit the whole app works offline. Spoken instructions use a
recorded voice that ships with the app (see [Voice](#voice)), so they stay on the device too.
Only if a grown-up picks a device voice marked "needs internet" does the browser send spoken
words to that voice's provider.

---

**Live:** <https://gsbrownii.github.io/little-loops/> (GitHub repository
[gsbrownii/little-loops](https://github.com/gsbrownii/little-loops)).

## Run it on your computer

Any static web server works. The included one needs only [Node.js](https://nodejs.org) 22+
(no `npm install`; there are zero dependencies):

```bash
npm start
```

Then open <http://localhost:8080/>. To test the GitHub Pages sub-path setup
(`/little-loops/`), use `npm run start:subpath` and open <http://localhost:8080/little-loops/>.

> Service workers (offline mode) and installing only work on `https://` or `localhost`.
> To try it on a real tablet, deploy to GitHub Pages (below). That's the easiest way to
> get HTTPS.

> **Seeing your edits:** the local copy uses the offline cache too, so after you change any
> file (a level, art, a puzzle or code) a normal reload still shows the old version. Run
> `npm run precache`, then reload and wait a moment on the start screen: the app swaps in the
> new version by itself (reload once more if you went into a game too quickly). A hard reload
> (Ctrl+Shift+R) shows your edits for that one load only; the next normal reload goes back to
> the cached copy until you run precache.

## Deploy to GitHub Pages

1. **Prepare** (every time you change anything). The service worker's cache version is a
   hash of all app files, so it must be regenerated after any edit (to see the change locally
   too), or returning visitors won't get the update:
   ```bash
   npm run precache
   ```
   ```bash
   npm run validate
   ```
   ```bash
   npm test
   ```
   If any of these reports ERROR, STALE or FAILED, don't publish. Copy the failing lines and
   ask a developer.
2. **Create a repository** on GitHub, e.g. `little-loops`. Pages is free for public
   repositories; a private one needs a paid plan.
3. **Upload the files.** Put the *contents* of this folder at the repository root, so that
   `index.html` is at the top level. Either:
   - **Git:**
     ```bash
     git init && git add . && git commit -m "Little Loops" && git branch -M main
     ```
     ```bash
     git remote add origin https://github.com/YOUR-NAME/little-loops.git && git push -u origin main
     ```
   - **No git:** on the repository page choose **Add file → Upload files** and drag in
     everything in this folder (including the hidden `.nojekyll` file), then **Commit**.
4. **Turn on Pages:** repository **Settings → Pages → Build and deployment → Source:
   "Deploy from a branch" → Branch: `main` / `(root)` → Save**.
5. After about a minute the app is live at `https://YOUR-NAME.github.io/little-loops/`.
   Open it once while online; after that it works offline.

**Updating later:** edit; if you changed anything the app says (levels, puzzles, phrases), run
`npm run voice` (see [Voice](#voice)); then `npm run precache`, `npm run validate` and
`npm test`; then commit and push:
```bash
git add -A && git commit -m "Describe the change" && git push
```
(Or upload the changed files plus `sw.js` on GitHub.) Devices pick up the new version the next
time the app is on its start or home screen. It never reloads in the middle of a game.

`.nojekyll` tells GitHub Pages to serve the files as-is. The app uses only relative URLs, so
it works at any sub-path or on a custom domain.

## Put it on a tablet

- **iPad / iPhone (Safari):** open the site → **Share** → **Add to Home Screen**.
- **Android (Chrome):** open the site → **⋮** menu → **Install app** (or *Add to Home
  screen*). The grown-up settings screen also shows an **Install** button when the browser
  offers one.
- Open it once online and leave it on the start or home screen for a minute or two (on Wi-Fi: the
  recorded voice is about 10 MB) so everything is cached; then airplane mode is fine. If it was
  closed sooner, the app still works offline and any line whose recording did not arrive yet is
  spoken by the device voice; the next online start downloads the rest.
- Tip: iOS **Guided Access** or Android **screen pinning** keeps kids inside the app.

## Grown-up settings

Tap the **gear** on the home screen, then **press and hold the yellow button for 3 seconds**
(the parent gate; it also protects **Print** in Coloring). Settings:

- Spoken instructions on/off, voice speed, and the voice: **Emma** (the recorded Little Loops
  voice, the default) or any voice built into the device. Device voices marked "needs
  internet" won't work offline.
- Sound effects on/off.
- Robot Puzzles: **Unlock all puzzle levels**.
- Loop Machine: **Read word answers aloud** (for kids who can't read the Big/Super answers yet).
- **Players**: add a player (up to 4; each an animal), change a player's animal, or remove one
  (that deletes their progress). With two or more, the app asks "Who is playing?" at the start
  and the face on the home screen switches player.
- Install app, **Reset progress** (for the player playing now; keeps these settings), privacy note.
- **Backup**: **Save file** downloads `little-loops-backup-<date>.json` (every player and these
  settings); **Choose file** restores one, replacing what is on the device (it asks first). Use it
  to move to a new tablet or to keep a safe copy.

## Project layout

```
index.html  manifest.webmanifest  sw.js  .nojekyll
css/base.css                     shared look: buttons, top bar, home, parent gate, print
js/app.js                        start screen, home, router, module loader
js/core/                         speech, sound, storage (one slot per player), players + backup, drag & drop, parent gate…
js/modules/robot/                Robot Puzzles   (logic.js = the pure rules)
js/modules/coloring/             Coloring        (scene.js = the pure SVG renderer)
js/modules/machine/              Loop Machine    (tokens.js = picture/number/word tokens)
js/modules/games/                Games           (checkers/ and chess/: rules.js + robot.js = the pure engines;
                                                  chess/content.js = lesson and puzzle rules)
data/games/chess.json            chess lessons and puzzles (checked by tools/validate-chess.mjs)
js/modules/puzzles/              Puzzle Box      (cuts.js, sudoku.js, sliding.js, maze.js = the pure generators)
data/puzzles/puzzles.json        Puzzle Box sizes and pictures (checked by tools/validate-puzzles.mjs)
js/modules/school/               Loop School     (generators.js, engine.js, progress.js = the pure question engine)
data/school/                     Loop School levels, pictures and math skills (checked by tools/validate-school.mjs)
js/modules/music/                Loop Band       (model.js = the pure song rules and loop clock; synth.js = the instruments)
data/music/band.json             Loop Band instruments and their ready-made patterns (checked by tools/validate-music.mjs)
data/app.json                    which games appear on the home screen
data/robot/levels.json           the 15 robot levels
data/coloring/*.json             animals, accessories, backgrounds (line art as shape data)
data/machine/rounds.json         the Loop Machine puzzle bank
schemas/                         JSON Schemas for every content file
art/  icons/                     mascot, home tiles, app icons
audio/emma/                      the recorded voice: one small MP3 per spoken line + index.json
tools/                           local server, validators, precache, icons, tests (not deployed to the cache)
docs/ARCHITECTURE.md             module contract + specs for each game
docs/CONTENT-FORMAT.md           every content format, for people and for AI generators
TESTING.md                       what still needs checking on real tablets
```

## Content is data (ready for an AI content feature)

Every level, art part and puzzle is JSON, separate from the code, with a JSON Schema in
`schemas/` and a validator. A future AI feature can generate new files in the same format,
check them with `node tools/validate.mjs --root <folder>`, and drop them in. The renderers
sanitize everything, so bad or malicious content can't inject markup. See
`docs/CONTENT-FORMAT.md`.

To add a new activity, follow "Future modules" in `docs/ARCHITECTURE.md`. To add a Story Movie
story, see section 8 of `docs/CONTENT-FORMAT.md` (`story/1`).

## Voice

Everything the app says is pre-recorded in a natural voice (**Emma**, a British English voice
from the free, open-source [Kokoro](https://github.com/thewh1teagle/kokoro-onnx) text-to-speech
model), so it sounds the same on every device and works offline. The clips (about 1,300 short
MP3s, about 10 MB) live in `audio/emma/`. A line without a recording, such as a newly added
puzzle, is spoken by the device's own voice until it is recorded, so new content never breaks.

**After changing anything the app says**, record the new lines (only new or changed lines are
recorded, in the voice pack `js/config.js` points at, with that pack's voice and settings), then
refresh the offline cache:
```bash
npm run voice
```
```bash
npm run precache
```
`npm run validate` warns if any line is missing a recording, or if clips are no longer used
(the next `npm run voice` removes those).

**One-time setup** on a new computer: Python 3.11, 3.12 or 3.13 (3.12 recorded the current
pack; the pinned kokoro-onnx 0.6.1 does not install on 3.14+), about 400 MB, kept outside this
folder (set `LL_VOICE_HOME` to use another folder). The exact package versions are pinned in
`tools/voice/requirements.txt`, so new lines are pronounced like the old ones.
- **Windows** (folder `%LOCALAPPDATA%\little-loops-voice`):
  ```bash
  py -3.12 -m venv "$LOCALAPPDATA/little-loops-voice/venv"
  ```
  ```bash
  "$LOCALAPPDATA/little-loops-voice/venv/Scripts/python" -m pip install -r tools/voice/requirements.txt
  ```
- **macOS / Linux** (folder `~/.local/share/little-loops-voice`):
  ```bash
  python3.12 -m venv ~/.local/share/little-loops-voice/venv
  ```
  ```bash
  ~/.local/share/little-loops-voice/venv/bin/python -m pip install -r tools/voice/requirements.txt
  ```

Then download `kokoro-v1.0.onnx` and `voices-v1.0.bin` from the kokoro-onnx
[releases page](https://github.com/thewh1teagle/kokoro-onnx/releases) ("model-files-v1.0")
into the `models` folder next to `venv` (e.g. `%LOCALAPPDATA%\little-loops-voice\models\`).

**A different voice:** record a complete new pack into its own folder, e.g.
`npm run voice -- --voice af_heart --name Heart --lang en-us --out audio/heart` (about 45
minutes), point `voicePack` in `js/config.js` at `audio/heart/index.json`, delete the old
`audio/emma` folder, then run `npm run precache`. From then on a plain `npm run voice` records
new lines into `audio/heart` with that voice. (`npm run voice` refuses to change the voice,
language, speed or bitrate of an existing pack unless `--force` re-records every line, so one
pack never mixes two voices.)

## Scripts

| command | what it does |
|---|---|
| `npm start` | local server on port 8080 |
| `npm run start:subpath` | same, under `/little-loops/` like GitHub Pages |
| `npm run validate` | checks all content (including every spoken line), the registry, schemas and the offline cache list |
| `npm run validate:levels` / `validate:art` / `validate:machine` / `validate:chess` / `validate:puzzles` / `validate:school` / `validate:music` | one content type in detail |
| `npm run precache` | regenerate `sw.js`; run after every edit (to see it locally) and before every deploy |
| `npm run precache:check` | fail if `sw.js` is out of date |
| `npm run icons` | re-render the PNG icons from `icons/icon.svg` |
| `npm run voice` | record any new spoken lines in the voice pack set in `js/config.js` (Emma; see [Voice](#voice)) |
| `npm run voice:check` | fail if any spoken line has no recording |
| `npm run test:checkers` | checkers rules, robot, tap help and game flow tests (node, a few seconds) |
| `npm run test:chess` | chess rules (perft), robot, game flow, lessons, puzzles and tap help tests (node, about 10 seconds) |
| `npm run test:puzzles` | Puzzle Box generator tests: 1,000 sudoku grids and 1,000 mazes per size, sliding boards and their hints, jigsaw cuts, look-alike pieces, saves (node, a few seconds) |
| `npm run test:school` | Loop School tests: every math generator over 2,000 seeds per step, the miss ladder, the marble jar, spoken lines (node, a few seconds) |
| `npm run test:story` | Story Movie tests: the timeline runner with a fake clock (order, `with`, pause, skip, voice-off timing), props, default colors for every region, the validators, every shipped story played to its end, and that Coloring still renders exactly as before (node, a few seconds) |
| `npm run test:music` | Loop Band tests: the instrument file and its rules, step taps, the pentatonic scale, the speeds, the loop clock staying on the beat, new songs, repair of broken saves, the 6-song limit (node, under a second) |
| `npm run test:players` | Players and backups on the real storage code: one player as before, progress kept apart, shared settings and game switches, reset and remove, backup save / check / restore, broken records (node, under a second) |
| `npm run test:maker` | Story Maker tests: the say-line file, new movies, strip edits and limits, repeats unrolled like Robot Puzzles, "together", the running card mapped back from the real runner, hundreds of random movies that stay valid story/1 through save and load, and repair of broken saves (node, a few seconds) |
| `npm test` | end-to-end smoke test in headless Chrome (all games incl. Loop School visits and a Story Maker movie made, played and stepped by taps, offline, sub-path, layouts; about 20 minutes) |
| `node tools/render-coloring.mjs --sheet combos` | preview coloring art (writes `coloring-combos.png` to your temp folder and prints the path; never write previews into this folder, or they get uploaded) |

The tools need Node 22+ and Chrome or Edge (found automatically; set `CHROME_PATH`
otherwise). Running the server directly in Git Bash on Windows? Write the sub-path without
a leading slash (`node tools/serve.mjs 8080 --base little-loops`): Git Bash turns
`/little-loops/` into a Windows folder path.

## Renaming the app

Change the name in `js/config.js` (`name` only), `index.html` (`<title>`,
`apple-mobile-web-app-title` and the `<noscript>` message) and `manifest.webmanifest` (`name`,
`short_name`). Then run `npm run precache`. **Never change `storageKey`** in `js/config.js`:
it is where every family's stars and pictures are saved, so changing it erases their progress.
