# What a film saves as

Read this when the person asks what the film can be saved as, or what a saved file holds: its size, its frame rate,
its sound, a transparent background. Exporting is theirs, from the page: you make no video or audio file of the film.

From the page's Export dialog (`Artifact {action: "open", url, panel: "export"}` under a host) the person saves:

- **MP4**: 720p by default or 1080p, at the full, half or a quarter of the frame rate, at a chosen quality, with the
  score, any voiceover and the sound of clips that play theirs.
- **GIF**: a looping picture, without sound.
- **MOV**: QuickTime Animation with an alpha channel and the sound as PCM, so a film whose `background` is
  `transparent` lays over footage in a video editor. 720p or 1080p at the MP4's frame rates, with no
  size limit; its frames are kept lossless, so it is far bigger than the MP4. MP4 and GIF turn the transparent background black.
- **Standalone HTML**: one file that plays the film offline, assets inlined.
- **Source ZIP**: that player as `index.html` beside the film's modules, assets, fonts and their licences, and the
  score as `score.mid` when the film has one (a General MIDI track per instrument, drums and effects on channel 10).

Through a host, files up to 512 MB save to the person's Downloads folder; a larger one goes to the browser's downloads.

A source ZIP comes back as a film: Open Artifacts' own command line (not this skill's `scripts/cli.mjs`) makes one
into a new motion artifact with `open-artifacts import <file.zip> [--folder <dir>]`, from this type's export or from
Motion on claude.ai (`film/meta.json`, `film/script.js`, `modules/`). The film is named from its title; the cut, every
module and the assets (as uploads) come back. The readme, `index.html`, `score.mid` and `fonts/` are left out, made
again by the next export; any other file is left out and named in the answer's `notes`. A ZIP that cannot be stored as
a film (no title, a name the film does not take, text that is not UTF-8) is refused, naming the file. Run `check` on
the new film before you change it, and `upgrade` when its `scenes.json` has no `"prompt": "2"`.

A rough film warns that it isn't finished before it exports. Export runs in the person's browser; you make no video or
audio file of the film yourself; trimming and converting a video of theirs before you upload it is different, and
allowed (`reference/footage.md`). Asked for this film at another aspect ratio, add that ratio to the film
(`reference/ratios.md`); make a second film only when they ask for one ("Make this animation again in another aspect
ratio").
