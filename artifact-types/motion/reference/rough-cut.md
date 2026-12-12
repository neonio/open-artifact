# The film's records

This page holds the first batch and how a scene module is built. SKILL.md says when each step happens; finalize.md says
how the film gets drawn. The example is another film's (a bell foundry's open day): copy how it's built, never its
scenes, words, colors, typeface, shapes or times.
The last section, "Every document", lists the whole store and its limits.

## The first batch

It goes out as soon as the brief and the story are settled in thought (finalize.md §1), before a single drawing, in this
order. From then on the film plays, a plain card standing in for each scene not yet written. Under a host it is one
ArtifactData call; standalone, one `open-artifacts write-db <root> '<writes>'` with the same writes (`path` in place of
`collection` and `doc_id`):

```
{action:"batch", url, writes:[
  {op:"set", collection:"film", doc_id:"meta", data:{"v":1,"title":"…","updatedAt":"<UTC ISO, now>"}},
  {op:"set", collection:"modules", doc_id:"scenes.json", data:{"kind":"json","text":"…"}},
  {op:"set", collection:"modules", doc_id:"base.css", data:{"kind":"css","text":"…"}},
  {op:"set", collection:"film", doc_id:"script", data:{"code":"window.CUT = kit.scenes();"}}]}
```

**`film/meta`**, then **`modules/scenes.json`** (`kind` json):

```json
{"v":1,"stage":"rough","prompt":"2","look":"First bell: A drawn brick yard in morning light, with smoke and long shadows",
 "palettes":[["#17455C","#FFC24B","#FFF1DE","#2A1410"],["#10201D","#3E8F84","#C9E4DC","#D98A3D"],["#F3EFE6","#7A4B2A","#2B211A","#C8962E"]],"theirs":0,
 "width":1920,"height":1080,"fps":60,"background":"#F3EFE6",
 "fonts":{"sans":{"family":"…","or":"…"}},"scenes":[
  {"id":"yard","name":"The yard","dur":3,"desc":"Gates open on the foundry yard; the date sets in."},
  {"id":"pour","name":"The pour","dur":4.5,"desc":"The ladle tips; bronze runs into the mould."},
  {"id":"ring","name":"First ring","dur":4,"desc":"The bell swings once; the birds go up."},
  {"id":"come","name":"Come and see","dur":3.5,"desc":"End card: day, place, free entry."}]}
```

**Scenes.** Each scene is a single shot, and a shot usually lasts 2 to 5 seconds: so roughly three to five scenes for 10
seconds, five to eight for 20, seven to twelve for 30. The player reads 24 at most, and the seconds sum to the Length
answer, 36000 (10 hours) at most. Every scene paints its picture (paint.md), flatly where the look or the brand is flat
(motion.md); only an overlay's scenes don't. Each scene makes one clear point, not one symbol, that the viewer can take
in at once: cut what doesn't serve it, and keep the detail that does. When the film sells or explains software, most
scenes show its screens being used (finalize.md). A common shape runs from a shot that establishes the place, through
the subject's arrival and the event itself, to an end card held for 3 s or longer; that is a habit, not a rule: a poem
may want one long drifting shot. A film that explains plans its scenes by explainer.md: the viewer's question in the
first, then one action on its subject a scene, each `desc` naming the action and the state it leaves. Nothing blinks or
cuts more than three times a second, rough or finished.

The aim: one good idea, a look and a light that belong to this film, and every shot finished.

**Ask yourself two things before the list goes out,** each its own step of thought. First: *which real event could this
setting or metaphor call up?* If it would recall an atrocity, a terror attack, a mass disaster, relocate the film,
however light its tone, unless that event is what it is about. Little is needed for it: an aircraft close to tall
towers, a single freight wagon on bare tracks, or empty straight track that runs past a tower on stilts or a long brick
shed toward the horizon. Rails that appear in a film bend or run across the frame, with a train, people or greenery on
them. Second, when the film launches, sells or explains something: *what would a viewer who knows nothing take away from
the pictures alone?* Wherever the ask provides them, give each of these a moment that shows it: what the thing is, whom
it serves, why it matters, and what the viewer should do next. A link, claim or feature only they could supply stays
out.

**With a score, and no voice and no clip that has sound, the film is cut to its music.** Every film gets a score, unless
they asked for silence or the film will run as a loop, a GIF, or on a booth or lobby screen. Choose the tempo now,
unless they gave a tempo or a style, by the second letter of the title's last word (passing over words like launch,
reel, update or video). Calm films, explainers, stories: a → 75, e h n → 80, o → 85.71, i u y r l → 96, any other letter
→ 100. Everything else (launches, promos, updates, sizzle reels): a → 114.29 (100 when the third letter falls in n to
z), e → 96, i → 133.33, n u y → 125, r l → 106.67, h t s → 100, any other → 120; where the mood plainly argues against
the result, take another tempo from these lists. One bar of four beats lasts 3.2 s at 75, 3 at 80, 2.8 at 85.71, 2.5 at
96, 2.4 at 100, 2.25 at 106.67, 2.1 at 114.29, 2 at 120, 1.92 at 125 and 1.8 at 133.33. Except for the last scene, and
any whose seconds they gave, each `dur` is a whole number of those bars, so that the song's sections begin on cuts;
where half a bar lasts a second or more, two half-bar scenes may split one bar. In an upbeat film, give most scenes one
or two bars, and at the climax a burst of half-bar cuts when the tempo is 120 bpm or less.

- `id`: lower-case letters, digits and `-`, a letter first, 32 at most. It never changes and no two are alike, because
  comments and the user's own edits hang on it. A bad `id`, `dur` or count stops the whole film.
- `name`: one to three words (48 characters at most), for a listener: "The pour", not "Scene 2".
- `dur`: seconds, greater than 0. `desc`: a single sentence saying what happens, written in the film's language and
  readable by someone who can't see the picture: what appears, plus any text or color that means something. Revise it
  after you draw the scene. A person in it follows motion.md's rule on people, with head and body in the frame; no scene
  is a hand or a limb on its own.

One continuous action (one window, one camera move, one cursor's errand) is ONE scene, however long: nothing carries
over a cut. The one exception: a character or object that moves about or travels (a window, screen, cursor, card or logo
is not one). Where two scenes in a row show it, the second **begins with it exactly where the first's code left it**
(place, pose, speed), framed the same or seen closer or wider at that same instant; its keys in the plan pick up where
the previous scene's keys stopped.

**How a scene comes on.** Most scenes just cut in. Give a scene an `enter` when the entire picture changes and a hard
cut would jar: `"push"` for the next step in a series, `"wipe"` for a before and after, `"fade"` when time passes or the
place changes, `"iris"` to reveal something in the middle of the frame. It uses the first 0.6 s of the scene, or the
seconds you give: `"enter":{"kind":"fade","dur":1}`, up to 1.5. Meanwhile the previous scene stands frozen, so its
motion should settle before it ends, and this scene's words should arrive once the transition is over. If the outgoing
and incoming scenes share a set, a screen or a moving thing, use a cut, since a transition would show it twice. Cuts
that land on an action or a beat are never turned into transitions. Use few of them: the player gets 1.5 s at load to
prepare them all, and one it hasn't prepared plays as a cut.

**Other fields.**

- `prompt`: `"2"`, on every film: it marks the film as written the way these pages describe. Keep it each time you write
  `scenes.json`.
- `stage`: stays `"rough"` until the batch that follows the last scene (finalize.md §4); the page reads it as "not done
  yet".
- `width`, `height`: vertical (Reels, TikTok, Shorts) is 1080 by 1920.
- `background`: the picked ground; `"transparent"` for graphics made to lay over footage (motion.md, "Overlays"), whose
  `.ground` paints nothing and carries no backdrop.
- `look`: the look in words, for whoever draws the scenes, perhaps in another conversation: the picked option's name and
  line, plus their Style text about the look or feel, copied exactly (a named style, artist or era is kept as
  typed); leave out the rest of what they typed in it, their subject and their facts included. When the choice was yours (or they
  handed it to you), give it a name and line you made up. Check the look line, before writing it, against motion.md's never-draw list: no red rising sun with rays; no spread eagle or heroic figure against a red or pale disc, rays or a field of red. A sunset, a moon or a sunrise that the person asks for stays.
- `palettes`: every palette the Colors question offered, picked or not, in the order shown (the picked one is not moved
  up), each its four colors as `#rrggbb` in role order (ground, main, second, accent); for a palette offered in words alone, settle its
  four now. `theirs`: how many of them, from the first, are the user's. If they answered Other or in words of their
  own, the palette you made of that stands first and counts as theirs.
  With no Colors question: the film's own four alone, `theirs` 1 if they are the user's, else 0. Keep both keys at every
  later write: the page offers them again.
- `lang`: the language the film's words are in, as a language tag (`"en"`, `"de"`, `"pt-BR"`).

**`fonts`** names the film's faces, in four optional slots: `sans`, `serif` and `mono` for text, `display` for headlines. A
slot takes one of the ten faces that ship with the player, by id, or nearly any Google Fonts family with the nearest of
the ten to stand in: `{"family":"…","or":"…"}`. Name it from memory and look nothing up; the player fetches it, and `or`
shows where it can't. A family brings weights 400 and 700, or its nearest, never thickened; for others list them, four at most:
`"weights":[400,800]`. With `display` unnamed, headlines take `sans`. A line must still fit where `or` shows, so leave it room.
With a design system in play, its faces come first: from `type.families` in its `tokens.json`, a family Google hosts goes in its slot by name. Keep `fonts` at every later write. Never download a font or search the machine for one.

The ten. Text: `plus-jakarta-sans` (wide), `manrope` (round), `space-grotesk` (angular), `instrument-sans` (narrow),
`fraunces` (serif), `dm-mono`, `departure-mono` (pixel), these two of one weight. Headlines: `fraunces-display` (hairline,
one weight, the only italic), `inter-display` (loud, to 900), `shantell-sans` (hand-drawn, slants from 600 up). `manrope` goes to 800.

**Each film chooses its own face.** Picture the kind of lettering that belongs in its world (a hymn book, a shop sign),
and choose a single family in that spirit that is fit for work and has a bold weight for headlines, and put it in
`sans`, serif or not. Space Grotesk, Bricolage Grotesque and IBM Plex have been seen too often: reach for them only on
request, as the brand's own face, or when no other family fits. Set `display` only if a headline face comes from them or
their design system, or the film plainly calls for a second face. Put a handwritten or novelty face (such as
`shantell-sans`) in any slot only on request, or when it is their brand's own. Keep `mono` for code and numbers. A
counting number uses `tabular-nums`, in a mono face or in `instrument-sans`, `space-grotesk`, `plus-jakarta-sans` or
`inter-display`.

If the user names a family, use it, spelt right, in the slot they mean (titles: `display`; the text: `sans`; the whole film:
`sans` and no `display`; one of the ten: its id), or the nearest Google family if it isn't Google's, and say so:
"X isn't on Google Fonts, so I chose Y, the closest match there, and I'll use X if you send me its font files." Of a fetched family
they named (Z is the shipped face underneath, or "a system font" for words the ten can't spell), say "X loads from Google Fonts when the animation opens, and Z shows instead if X can't load." With no `fonts` and no font file of theirs, say "The text uses each device's default font, so send me the font files if you want a specific one." In the one closing sentence, what you refused or
the Export note comes first, then these font notes; after a font note, what you made up gets a short sentence of its own. Font files they gave go in as assets over the nearest of the ten, with no
`display` of yours, each named by its stem in `base.css` ahead of the stack (`#stage { font-synthesis:style; font-family:"Face-400", var(--sans, system-ui, sans-serif) }`); a bold is a face of its own. The ten have Western European letters only: for other scripts use one or two well-known Google families that hold
them, and for Chinese, Japanese or Korean leave `fonts` out.

**`modules/base.css`** (`kind` css), six lines at most for now: the picked colors as variables, each once, a plain
`#rrggbb`, no two alike (the page reads them to offer palettes); `.ground`, the element every scene paints first, at the bottom; the type stacks,
written as below or as `var(--serif, Georgia, serif)` or `var(--mono, ui-monospace, monospace)`, never a family's name
(`#stage` wears the one most words wear); the few classes every scene uses. Pin a group of words by the edge it grows
away from, so that a line that wraps has room on any shape of film.

```css
#stage { --ground:#F3EFE6; --main:#7A4B2A; --second:#2B211A; --accent:#C8962E; color:var(--second); font-family:var(--sans, system-ui, sans-serif) }
.ground { position:absolute; inset:0; background:var(--ground) }
.words { position:absolute; margin:0; display:flex; flex-direction:column; gap:24px } .words > * { margin:0 }
.line { font-family:var(--display, var(--sans, system-ui, sans-serif)); font-size:84px; line-height:1.05; font-weight:700 } .sub { font-size:36px }
```

**`film/script`**, last: `{"code":"window.CUT = kit.scenes();"}`, that line and nothing else, for the film's whole life.

**A film whose every scene was added on the page** (`video-…` and `photo-…` scenes: `SKILL.md`, "Making a film").
In its first batch (with `if_match` on documents that already exist),
every one of those scenes stays in `scenes.json` with its id and its seconds, and keeps its module, until you rewrite a
`video-…` scene the way footage.md describes; a `photo-…` scene keeps its module and its `desc` unless they ask
otherwise.

**Show the page now — before drawing the world, scenes, score, or running
`check` —** so the person watches the rough cut play and sees each scene arrive live. Under a host: if the `publish`
result returned `open: "after_first_write"`, the page opens by itself on this write; **otherwise (when `publish` has
no `open` or says nothing opens by itself), show it right now:** if you have a built-in browser (browser panel, tab,
or browser subagent), **always open `view_url` there by default** — do not use `ShowArtifact` in place of it
(`ShowArtifact` only shows an inline card that can collapse or scroll out of view in a long build and does not open a
browser tab). Only when you have no built-in browser, call `ShowArtifact {url}` if your app visibly renders MCP Apps
inline, or call `Artifact {action: "open", url}` once if no preview opened visibly. Standalone, open the `url` that
`open-artifacts open` printed in your app's built-in browser or preview pane, if you have one; if you have none, give
the person the `url` in one line and go on in the same turn. Never show it before this batch (the page would be
empty), and never open or reload a browser tab again: it updates by itself at every write. That pane is the person's
view, so look at the film through stills, not by driving their page.

## A scene

One document per scene: `modules/scene-pour.js` (`kind` js) for the scene `pour`. The player looks for that name and no
other. For a complete example see paint.md; below is only the skeleton.

```js
const { seg, eio, lerp } = kit;
kit.scene('pour', {
  init(kit) {
    kit.stage.append(kit.h('<div class="ground"><div class="pour-ladle"></div></div>'));
    this.ladle = kit.stage.querySelector('.pour-ladle');
  },
  render(t) {
    this.ladle.style.transform = 'rotate(' + lerp(4, -24, eio(seg(t, 0.3, 1.2))) + 'deg)';
  },
});
```

- One `kit.scene` call per module, for its own id. Top-level code holds only constants and that call, never DOM work. Drawings that
  go on `W` belong in the shared modules (finalize.md), never in a scene's file.
- `init(kit)` builds the scene once inside `kit.stage`. It's optional and may be async. The whole film loads again at
  every write, so keep it light, and await whatever `render` needs: the player tries `render(0)` as soon as `init` settles,
  and a throw there fails the scene.
- `render(t, kit)` is required, synchronous and pure: it sets every varying property from `t` alone, in seconds since the
  scene began. No CSS transitions or animations, no timers, nothing remembered from the frame before. What `init` built
  goes on `this`, under any names but `init`, `render` and `rough`.
- A scene's `kit` is its own: `kit.stage` fills the stage and has no ground of its own, and what `kit.css` and `kit.svgLayer`
  make stays in the scene. `kit.dur` is the scene's seconds, `kit.start` where it begins; `kit.video`'s `start` and `kit.typist`'s
  `t0` count from the scene's beginning. `kit.fx` is one canvas shared by all scenes: set its state in `render`, never in `init`.
- Scenes cut from one to the next. Open what moves about as it was left; else build each to stand alone, holding its
  first and last picture for a `t` below 0 or past `kit.dur` (`seg` does). The first scene at `t` 0 is the poster and
  thumbnail: never blank.
- A scene's class names and ids begin with its id (`pour-ladle`). `scenes.json`, `base.css`, `shared.js`, `score.js` and names
  starting `scene-`, `shared-` or `layer-` belong to the player; don't give another module such a name.
- Helpers: `kit.el`, `kit.h` (wrap siblings in one root), `seg(t,a,b)` (0 to 1 across a to b), `lerp`,
  `clamp01`, `eo` `ei` `eio` (eases). The rest is in film-api.md.

Three things the page's own tools depend on:

- **A line of words, a drawing's labels and signs too, is ONE whole string literal in an HTML element, never svg `<text>`
  or `fillText` (svg the user gave aside).** The page lets the user retype it and finds it by those words, so no id, class or key is spelt like
  them. Word by word: `kit.TextFx` or `line.split(' ')`, never written in pieces.
- **Lines that belong together** sit in ONE flow container (`.words`), placed as a group, so that a line that wraps pushes
  the next one along. A lone line sits in a `.words` too.
- **Markup goes in single-quoted strings, `style="…"` in double quotes, no quotes inside a style:** a nested quote silently
  ends the style, and the rest is lost.

`modules/{retyped,recolored,refaced,fetched-fonts,recut,laid,hand-titles,retouched}.json` belong to the page and record its edits:
you never write or delete them (the store refuses them for you). If the film holds one besides fetched-fonts.json, first read
`reference/by-hand.md`.

A change, Scenes missing or broken, How rough, Finalize ("A rough cut redrawn"), Cut short: now in `reference/later.md`.

## Every document

The whole store, and its limits. `SKILL.md` names the documents; this table says what each holds.

| Document | Holds |
|---|---|
| `film/meta` | `{"v": 1, "title", "updatedAt"}`. The title is at most 120 characters; rename the film with `update` `{title}`. |
| `film/script` | `{"code": "window.CUT = kit.scenes();"}`, that line and nothing else for the film's whole life, written last in the first batch. (An older film with no `scenes.json` sets `window.CUT` itself: `reference/later.md`.) |
| `modules/scenes.json` | `{"kind": "json", "text": "…"}`: the list of scenes and how each comes on, the stage, size, frame rate, palettes, fonts, `"prompt": "2"`, and the film's other aspect ratios (`reference/rough-cut.md`). |
| `modules/base.css` | The film's named colors, the type and the classes every scene uses. |
| `modules/shared.js` | Runs a single time ahead of all scenes; creates `window.W`, then holds the plan and the runner that plays it (`reference/finalize.md` §2). |
| `modules/shared-<n>-<thing>.js` | The kit (`shared-1-kit.js`), and each place or thing that scenes share, one module each; they run after `shared.js` in the order of `<n>`, each in its own scope. |
| `modules/scene-<id>.js` | One scene: one `kit.scene('<id>', {init, render, rough?})` call. |
| `modules/score.js` | `kit.score((S, T) => …)`: the music and effects (`reference/sound.md`). |
| `modules/narration.js` | `kit.narration((T) => ({lines: […]}))`: a voiceover, or a clip's own sound, and its captions (`reference/voice.md`). |
| `modules/<name>` | Any other module: `{"kind": "css" \| "html" \| "js" \| "json" \| "text", "text"}`, read with `kit.module(name)` or `kit.json(name)`. |
| `assets/<name>` | `{"ref": "/_blob/<32 hex>" \| "data:…;base64,…", "mime", "w"?, "h"?}`: an image, font, clip or voice clip (`reference/film-api.md` §1). A clip's document may add `"note"`, at most 200 characters: which of their videos and which of its seconds it holds, never their file name (`reference/footage.md`). |
| `film/versions`, `versions/<id>`, `version-modules/<id>.<module>`, `version-edits/<id>.<record>` | The film's other versions, each a whole edit of its own (`reference/versions.md`). `version-edits/` is the page's. |

On disk each is `db/<path>.json` (`db/modules/scene-pour.js.json`). Names match `[A-Za-z0-9][A-Za-z0-9_.-]{0,63}`. The
player reserves `scenes.json`, `base.css`, `shared.js`, `score.js`, `narration.js`, and every name starting with
`scene-`, `shared-` or `layer-`; give no other module such a name.

**Limits.** A document holds at most 200 KiB (as escaped JSON), `film/script` too. A module over that is split into
parts, `<name>~1` … `<name>~99`, which the player joins in order (the page's records are never split). The player
reads 500 modules and 16 MiB of them, 96 assets, and 2 MiB each of `film` and `assets`. A film has 1 to 24 scenes
and runs at most 36,000 seconds (10 hours); a scene's `init` gets 5 seconds, all of them together 15. A batch holds at
most 50 writes and 1 MB, and one refused write refuses all of it; so does a batch that would grow a collection past its
size (16 MiB for `modules`, 2 MiB for `film` and `assets`). `if_match` goes on a `set` or `delete` of a document
that exists: the sha256 your last read or write of it gave; a new document takes none. Standalone it is a field of the
write (`"if_match": "<sha256>"`): `write-db` refuses a stale one (`CONFLICT`) and checks nothing where there is none,
so give it for every document a person may have changed. A refused write to a document that exists, which
names no fault of its own, means the person can't edit this film: tell them it wasn't saved.

Write every document through `write-db` or ArtifactData: they check names and sizes and are all or nothing.
