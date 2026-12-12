## Sheets: pointing at cells and showing the person around

Read this before you give the person a link to cells, or send a walkthrough of where a figure lives or how it is
worked out. `read` and `readSheets` are as in core.md.

### Pointing at cells

A link can take the person to cells. While the Sheet's page server runs, `readSheets` gives `frame.artifactUrl`,
the page's address, and each sheet's `linkFragment`. A link is the address, `#`, the fragment, then each range
after a `~`, with `-` between a range's two corners: `<artifactUrl>#sheet-sht_k7m2q9rd4x.0~A2-D2~B1`. Opened,
it shows that sheet, scrolls to A2 and marks A2:D2 and B1; a table those cells are in stays in full view while
the rest of the sheet dims. One link names one sheet, and what follows the `#`
is 128 characters at most. It names cells by their place, so after rows or columns move it may point at
other values: make links from a fresh read. With no server running there is no `frame`, and no link to give.

### Showing the person around a Sheet

Asked where a figure lives, or how it is worked out, show it in the page: send a walkthrough, even of one
stop. Each stop is a place, written as a link's part from the `#` on, and a short text in plain words
about what lies there.

```
read <root> '{"kind":"showGuide","guide":{"stops":[{"at":"#sheet-sht_k7m2q9rd4x.0~B2","say":"The growth rate. The prices below all use it."},{"at":"#sheet-sht_k7m2q9rd4x.0~D2-D9","say":"Each year is the year before times 1 + B2. D5 is typed over its formula."}]}}'
  → {"shown":true}
```

- A walkthrough has 1 to 30 stops, and each `say` is up to 600 characters. Each `at` names a sheet of this
  Sheet and cells inside it; one that does not is refused, and nothing is shown.
- `{"shown":true}`: the owner's open page has it, the page they used last, and steps through it with them.
  Tell the person it is waiting on the Sheet. `{"shown":false}`: no page of theirs is open, or no server
  runs. Then give the stops in your answer, as links where you have `frame.artifactUrl`.
- A new walkthrough takes the place of the one before it. Once the person closes it, its stops are gone.
- It is for what the person asked. To tell them what you changed, the page's own summary of your edits
  already does that: send no walkthrough for it.
