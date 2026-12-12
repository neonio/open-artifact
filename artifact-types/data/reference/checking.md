# How the page ran: `check`, `runs` and `page`

Read this before you read `check` and `runs` after a write: at step 3 of Building one in `SKILL.md`, and before and
after every change. It says what each holds, which findings wait on the person, and what to do while nothing has
judged the page.

## Where it is told

The page first really runs in the dashboard the person has open, and only three documents in their own corner of
the store, `data/users/owner`, tell you how it went: `check`, `runs` and, while your turn runs, `page`, which holds
what it shows as HTML ("The page as it shows" in `reference/features.md`). Read them with `open-artifacts read-db
<root> data/users/owner`, or ArtifactData `list` of collection `data/users/owner`. They tell of the owner's page
alone: what other readers' pages did can't be read, so its absence says nothing of them. A fault you haven't read
about is one they will find. So look before you hand over, and again as often as it helps, until you judge the
page good or a fix changes nothing.

## `check`

`check` judges the page. Within seconds of a change to a file, or to a filter's `rules` that fixes or breaks them,
it gets a new `at` and says `checking`. `still_loading` means a query is running or waiting on the person. That is
no fault and can outlast your turn, so hand over and look again if you can. `not_shown` means their tab is hidden.
It ends at `passed`, when no code stopped and nothing it looks at is wrong, or at `failed`. Then its `page` list
says what threw or looks wrong, and its `sources` name a `{{name}}` whose rule is missing or wrong, or an answer
read in part (`items_unread`: a loader that reads `items` clears it). If a query never gave a result and nothing
else is wrong, `check` disappears and `runs` names that query.

## `runs`

`runs` exists only while something is wrong. It lists each query's `status` and message, what the code threw
(with `where`, the drawing it threw in, when it was one), and
marks that disagree with the data. `reauth`, `absent`, `connect` and `unchosen` wait on the person: `reauth` is a
server that refused its credentials, `absent` a connector that isn't in their `connectors.json`, is turned off
there or can't be started or reached, though `absent` can also be a tool the connector lacks, a mistake in the
dataset. `connect` and `unchosen` come from a host that asks the person before a page uses a connector. `declined`
is a connector turned off for this dashboard, or a page that can't reach connectors at all: its message says which.
Read `runs` whatever `check` says: only it has marks that disagree, and news of a write to neither a file nor a
rule, such as a dataset's query. Until loads finish, it may still describe the previous ones.

## When nothing has judged the page

Right after a write neither may be there yet, or `at` may still be older than your last change to a file, or to a rule
that fixes or breaks it: read again. If that stays so, or `checking` stays put, nothing has judged the page, most
likely because nobody has it open: show it as step 3 in `SKILL.md` says. Any query that only reads and that no open
page has run is yours to run, with your session's own tool for the same server, as stored, at the values the page first
runs with: every one if nothing has judged the page or it is `not_shown`, else each that it doesn't load on opening.
Fix what the code or your own result confirms, and say what still fails and who can fix it. A chart that the data, or
the person's own filter, leaves empty is no fault: say so and leave the page as it is. Take a snapshot of the page or
browse to it only if asked, since that keeps them waiting.
