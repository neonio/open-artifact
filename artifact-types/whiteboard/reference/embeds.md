# Embeds

Read this before you write or change an `html` element: a small working page on the board, for what must work
rather than be read (an app, a calculator, a poll, a prototype, a moving chart).

```jsonc
{ "type": "html", "x": 0, "y": 0, "w": 400, "h": 300, "html": "<title>Tip calculator</title><p>…</p>" }
  // an embed, a small working page for what must work rather than be read. It runs sealed with no network, so inline
  // everything. To keep what people enter: boardEmbed.load(), .save(object), .onLoad(fn) (below)
```

An embed holds about 16,000 characters, so stay well under that; beyond it the embed is cut off,
script and all. Inside it `localStorage`, `alert`, `confirm`, `prompt` and `eval` do nothing, and neither does a
form's submit, so every button that does something is `type='button'` with a click handler (a button inside a form
submits by default). Nobody tells you whether its script ran, so keep the script plain. The title tab above it takes
24 units of its `h`, so size the page to 100vh. Anything taller or wider than the box is clipped unless
some part of the page scrolls (`overflow: auto`).

## What an embed keeps

What people enter is kept with the board only if the embed's script does this, every line:

```js
var data = Object.assign({votes: [0, 0]}, boardEmbed.load());
function draw() { /* write data into the page */ }
function changed() { draw(); boardEmbed.save(data); }
boardEmbed.onLoad(function (theirs) { if (theirs) { data = theirs; draw(); } });
draw();
```

`load()` answers at once, with what was saved or `null`. `save()` takes the object itself, never a
string, and replaces all that `load()` returns, so keep everything in that one object. `onLoad()` hears
other people's saves and isn't called at the start. Call `changed()` from click and input handlers,
never from `onLoad`. Only saves from people who can edit the board are kept: a viewer sees the click take
effect, but nothing is stored. A timer saves the time it ends at, and `draw()` starts its tick again from that. A
prototype calls no `save()` unless the person asks: each person who opens it walks it alone.

`state`, what `load()` returns until someone saves, is a field of the `html` element: JSON text in a
string, as in `"state": "{\"votes\":[0,0]}"`, at most 16,384 UTF-16 code units counting the JSON punctuation
(the string's JavaScript `length`); the page drops anything longer. Editing an embed's html keeps
it; writing `state` over an embed people have used overwrites what they saved. Words from the board go
into `state`, never into `html` (whoever wrote them would be writing the page), and the script shows
them with `textContent`.
