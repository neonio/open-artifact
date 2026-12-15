/**
 * The Share panel's site cards as data (`lib/share-targets.ts`): what each card draws from a site's caps and its
 * share, for every standing of an option, both ways of sharing, a site with both, sites turned off, shares left on
 * them, and where a live share's access is changed.
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { ShareSiteView, SharesView, ShareTarget, ShareView, SiteCaps, SiteView } from '@openartifactsai/protocol';
import {
  accessChoices,
  blocksOf,
  autoShareOf,
  cardSummary,
  convertStopped,
  cardSync,
  currentAccess,
  editableView,
  linkLines,
  lingeringLines,
  liveSync,
  manageMode,
  sharesNow,
  sharePlaces,
  sharesRouteMissing,
  standingReason,
  switchAsks,
  syncOptions,
  accessWords,
  accountLines,
  convertText,
  failureAction,
  joinWords,
  lockedLine,
  lockedWords,
  signedInOnly,
  signInNeed,
  folderLine,
  ownLink,
  stopChoices,
} from '../src/lib/share-targets.ts';

const site = (id: string, patch: Partial<SiteView> = {}): SiteView => ({
  id,
  name: id === 'local' ? 'This network' : id === 'official' ? 'Open Artifacts' : id,
  url: id === 'local' ? null : `https://${id}.example`,
  builtin: id === 'local' || id === 'official',
  isDefault: false,
  enabled: true,
  account: null,
  state: 'signed_out',
  caps: {},
  signedIn: [],
  shared: 0,
  ...patch,
} as SiteView);

const snapshotCaps: SiteCaps = { snapshot: { access: ['link'], roles: ['viewer'], copy: true } };
const liveCaps: SiteCaps = { live: { access: ['restricted', 'link', 'public'], roles: ['editor', 'commenter', 'viewer'] } };
const bothCaps: SiteCaps = { ...snapshotCaps, ...liveCaps };

const card = (s: SiteView, patch: Partial<ShareSiteView> = {}): ShareSiteView => ({ site: s, target: null, offers: [], ...patch });

const snapshotTarget = (siteId: string, patch: Partial<ShareTarget> = {}): ShareTarget => ({
  site: siteId,
  sync: 'snapshot',
  url: `https://${siteId}.example/s/abc`,
  access: 'link',
  role: 'viewer',
  updated_at: '2026-12-01T00:00:00Z',
  auto: false,
  allow_copy: true,
  state: 'on',
  ...patch,
});

const liveTarget = (siteId: string, patch: Partial<ShareTarget> = {}): ShareTarget => ({
  site: siteId,
  sync: 'live',
  url: `https://${siteId}.example/a/board`,
  access: 'restricted',
  state: 'on',
  ...patch,
});

const network = (patch: Partial<ShareView> = {}): ShareView => ({
  id: 'board',
  lan: false,
  links: {
    editor: { on: false, url: 'http://10.0.0.2:4800/s/e' },
    commenter: { on: false, url: 'http://10.0.0.2:4800/s/c' },
    viewer: { on: true, url: 'http://10.0.0.2:4800/s/v' },
  },
  guests: [],
  ...patch,
} as ShareView);

describe('the way a card shares', () => {
  it('this network is always live; a share keeps its way; before one, the pick, else the first offered', () => {
    assert.equal(cardSync(card(site('local'), { offers: ['live'] })), 'live');
    const both = site('team', { caps: bothCaps });
    assert.equal(cardSync(card(both, { target: snapshotTarget('team'), offers: ['snapshot', 'live'] }), 'live'), 'snapshot');
    assert.equal(cardSync(card(both, { offers: ['live', 'snapshot'] })), 'live');
    assert.equal(cardSync(card(both, { offers: ['live', 'snapshot'] }), 'snapshot'), 'snapshot');
    // Offers nothing now (signed out): the first the site has at all.
    assert.equal(cardSync(card(site('official', { caps: snapshotCaps }))), 'snapshot');
    assert.equal(cardSync(card(site('empty'))), null);
  });

  it('a site with both ways gets the choice, snapshot first; one with one way does not', () => {
    const options = syncOptions(card(site('team', { caps: bothCaps })));
    assert.deepEqual(options?.map((o) => [o.sync, o.usable]), [['snapshot', true], ['live', true]]);
    assert.equal(syncOptions(card(site('official', { caps: snapshotCaps }))), null);
    assert.equal(syncOptions(card(site('local'))), null);
  });

  it('a way that is coming or paid shows in the choice, greyed with why', () => {
    const soon = syncOptions(card(site('official', { caps: { ...snapshotCaps, upcoming: { live: true } } })));
    assert.deepEqual(soon?.map((o) => [o.sync, o.standing, o.reason]), [['snapshot', 'available', null], ['live', 'upcoming', 'shareSoon']]);
    const paid = syncOptions(card(site('official', { caps: { ...snapshotCaps, upgrade: { live: true, url: 'https://official.example/plans' } } })));
    assert.deepEqual(paid?.map((o) => [o.sync, o.standing, o.upgradeUrl]), [['snapshot', 'available', null], ['live', 'upgrade', 'https://official.example/plans']]);
  });

  it('switching a snapshot to live asks first; the other way and a first share do not', () => {
    assert.equal(switchAsks('snapshot', 'live'), true);
    assert.equal(switchAsks('live', 'snapshot'), false);
    assert.equal(switchAsks(null, 'live'), false);
  });
});

describe('why an option is greyed', () => {
  it('names each standing', () => {
    assert.equal(standingReason('available', 'snapshot'), null);
    assert.equal(standingReason('upcoming', 'snapshot'), 'shareSoon');
    assert.equal(standingReason('upgrade', 'snapshot'), 'sharePaid');
    assert.equal(standingReason('other_sync', 'snapshot'), 'shareNeedsLive');
    assert.equal(standingReason('other_sync', 'live'), 'shareNeedsSnapshot');
    assert.equal(standingReason('unavailable', 'live'), 'shareNotOffered');
  });
});

describe('general access', () => {
  it('offers exactly the levels the site has for the way it shares, in a fixed order', () => {
    const both = card(site('team', { caps: bothCaps }));
    assert.deepEqual(accessChoices(both, 'snapshot'), ['link']);
    assert.deepEqual(accessChoices(both, 'live'), ['restricted', 'link', 'public']);
    assert.deepEqual(accessChoices(both, null), []);
  });

  it('this network: open to it or this computer only; a site: its share’s, or the site’s state where managed here', () => {
    assert.equal(currentAccess(card(site('local'), { local: network({ lan: true }) })), 'link');
    assert.equal(currentAccess(card(site('local'), { local: network() })), 'restricted');
    assert.equal(currentAccess(card(site('team', { caps: liveCaps }), { target: liveTarget('team') })), 'restricted');
    const sharing = network({ cloud: { access: 'public' } as ShareView['cloud'] });
    assert.equal(currentAccess(card(site('team', { caps: liveCaps }), { target: liveTarget('team'), manage: 'here', sharing })), 'public');
    assert.equal(currentAccess(card(site('official', { caps: snapshotCaps }))), 'link');
  });
});

describe('links', () => {
  it('a snapshot has its one link; the roles it does not give are greyed as not offered', () => {
    const c = card(site('official', { caps: snapshotCaps, signedIn: ['snapshot'], state: 'ready' }), { target: snapshotTarget('official') });
    const lines = linkLines(c, 'snapshot');
    assert.deepEqual(lines.map((l) => [l.role, l.standing, l.on, l.copy]), [
      ['editor', 'unavailable', false, false],
      ['commenter', 'unavailable', false, false],
      ['viewer', 'available', true, true],
    ]);
    assert.equal(lines[2]!.url, 'https://official.example/s/abc');
    assert.equal(lines[0]!.reason, 'shareNotOffered');
    assert.equal(lines.some((l) => l.toggle), false);
  });

  it('roles coming soon and paid ones say so, the paid one with its upgrade page', () => {
    const caps: SiteCaps = { ...snapshotCaps, upcoming: { roles: ['commenter'] }, upgrade: { roles: ['editor'], url: 'https://official.example/plans' } };
    const lines = linkLines(card(site('official', { caps })), 'snapshot');
    assert.deepEqual(lines.map((l) => [l.role, l.reason, l.upgradeUrl]), [
      ['editor', 'sharePaid', 'https://official.example/plans'],
      ['commenter', 'shareSoon', null],
      ['viewer', null, null],
    ]);
    // Not shared yet: the usable one's link comes with the share.
    assert.equal(lines[2]!.later, true);
  });

  it('a role only the other way gives says to switch', () => {
    const caps: SiteCaps = { snapshot: { access: ['link'], roles: ['viewer'] }, live: { access: ['link'], roles: ['editor', 'commenter', 'viewer'] } };
    const lines = linkLines(card(site('team', { caps }), { target: snapshotTarget('team') }), 'snapshot');
    assert.deepEqual(lines.map((l) => l.reason), ['shareNeedsLive', 'shareNeedsLive', null]);
  });

  it('this network: every role can be copied, turned on or off and reset', () => {
    const lines = linkLines(card(site('local'), { local: network({ lan: true }) }), 'live');
    assert.deepEqual(lines.map((l) => [l.role, l.on, l.copy, l.toggle, l.reset]), [
      ['editor', false, false, true, true],
      ['commenter', false, false, true, true],
      ['viewer', true, true, true, true],
    ]);
  });

  it('a live share managed on the site: its links as the daemon said them, to copy', () => {
    const target = liveTarget('team', { access: 'link', links: { commenter: { on: true, url: 'https://team.example/s/c' } } });
    const lines = linkLines(card(site('team', { caps: liveCaps }), { target, manage: 'site' }), 'live');
    assert.deepEqual(lines.map((l) => [l.role, l.on, l.copy, l.toggle, l.later]), [
      ['editor', false, false, false, true],
      ['commenter', true, true, false, false],
      ['viewer', false, false, false, true],
    ]);
  });

  it('a live share managed here: the site’s own links, with every change', () => {
    const sharing = network({ cloud: { access: 'link' } as ShareView['cloud'] });
    const lines = linkLines(card(site('team', { caps: liveCaps }), { target: liveTarget('team'), manage: 'here', sharing }), 'live');
    assert.deepEqual(lines.map((l) => [l.role, l.toggle, l.copy]), [['editor', true, false], ['commenter', true, false], ['viewer', true, true]]);
  });
});

describe('live shares: where access is changed', () => {
  const live = site('team', { caps: liveCaps, signedIn: ['live'], state: 'ready' });
  it('here (with the site’s state), reconnect, or on the site; nothing for the rest', () => {
    const sharing = network({ cloud: { access: 'link' } as ShareView['cloud'] });
    assert.equal(manageMode(card(live, { target: liveTarget('team'), manage: 'here', sharing })), 'here');
    // `here` without the state to draw: on the site.
    assert.equal(manageMode(card(live, { target: liveTarget('team'), manage: 'here' })), 'site');
    assert.equal(manageMode(card(live, { target: liveTarget('team'), manage: 'reconnect' })), 'reconnect');
    assert.equal(manageMode(card(live, { target: liveTarget('team'), manage: 'site' })), 'site');
    // An older daemon says nothing: on the site.
    assert.equal(manageMode(card(live, { target: liveTarget('team') })), 'site');
    assert.equal(manageMode(card(live)), null);
    assert.equal(manageMode(card(site('official', { caps: snapshotCaps }), { target: snapshotTarget('official') })), null);
    assert.equal(manageMode(card(site('local'), { target: liveTarget('local'), local: network({ lan: true }) })), null);
  });

  it('blocks: editable here; read-only with a reconnect line; Manage on the site otherwise', () => {
    const sharing = network({ cloud: { access: 'link' } as ShareView['cloud'] });
    const here = blocksOf(card(live, { target: liveTarget('team'), manage: 'here', sharing }));
    assert.deepEqual([here.people, here.access, here.editable, here.reconnect, here.manageOnSite, here.content], [true, true, true, false, false, 'live']);
    assert.ok(editableView(card(live, { target: liveTarget('team'), manage: 'here', sharing })));
    const reconnect = blocksOf(card(live, { target: liveTarget('team'), manage: 'reconnect' }));
    assert.deepEqual([reconnect.people, reconnect.access, reconnect.editable, reconnect.reconnect, reconnect.manageOnSite], [false, true, false, true, false]);
    const onSite = blocksOf(card(live, { target: liveTarget('team'), manage: 'site' }));
    assert.deepEqual([onSite.people, onSite.access, onSite.editable, onSite.reconnect, onSite.manageOnSite], [false, false, false, false, true]);
  });
});

describe('the blocks of a card', () => {
  it('signed out: sign in first; signed in: Share…; shared: its content and Stop', () => {
    const out = blocksOf(card(site('official', { caps: snapshotCaps }), { offers: [], refusal: { code: 'unauthorized', message: 'Sign in first.' } }));
    assert.deepEqual([out.sync, out.signIn, out.start, out.refusal], ['snapshot', true, false, null]);
    const ready = site('official', { caps: snapshotCaps, signedIn: ['snapshot'], state: 'ready' });
    const unshared = blocksOf(card(ready, { offers: ['snapshot'] }));
    // Not shared yet: one sentence and Share…; the access and links come once it is (the calm card).
    assert.deepEqual([unshared.signIn, unshared.start, unshared.access, unshared.links, unshared.content, unshared.stop], [false, true, false, false, null, false]);
    const shared = blocksOf(card(ready, { offers: ['snapshot'], target: snapshotTarget('official') }));
    assert.deepEqual([shared.start, shared.access, shared.links, shared.content, shared.stop], [false, true, true, 'snapshot', true]);
  });

  it('a site that refuses says why (and draws no access)', () => {
    const ready = site('official', { caps: snapshotCaps, signedIn: ['snapshot'], state: 'ready' });
    const b = blocksOf(card(ready, { refusal: { code: 'conflict', message: 'Its snapshot is on team already.' } }));
    assert.equal(b.refusal?.code, 'conflict');
    assert.equal(b.start, false);
    assert.equal(b.access, false);
  });

  it('the dual-mode site draws the picked way before it is shared', () => {
    const both = site('team', { caps: bothCaps, signedIn: ['snapshot', 'live'], state: 'ready' });
    assert.equal(blocksOf(card(both, { offers: ['live', 'snapshot'] }), 'snapshot').sync, 'snapshot');
    assert.equal(blocksOf(card(both, { offers: ['live', 'snapshot'] }), 'live').sync, 'live');
    // Signed in for one way only: the other asks to sign in.
    const half = site('team', { caps: bothCaps, signedIn: ['snapshot'], state: 'ready' });
    assert.equal(blocksOf(card(half, { offers: ['snapshot'] }), 'live').signIn, true);
    assert.equal(blocksOf(card(half, { offers: ['snapshot'] }), 'snapshot').signIn, false);
  });

  it('this network: its blocks while the type can share there, Stop while it is open to the network', () => {
    const open = blocksOf(card(site('local'), { local: network({ lan: true }), target: liveTarget('local'), offers: ['live'] }));
    assert.deepEqual([open.people, open.access, open.links, open.editable, open.stop, open.signIn], [true, true, true, true, true, false]);
    const closed = blocksOf(card(site('local'), { local: network(), offers: ['live'] }));
    assert.equal(closed.stop, false);
    const cannot = blocksOf(card(site('local'), { refusal: { code: 'unsupported', message: 'No page to share.' } }));
    assert.deepEqual([cannot.people, cannot.access, cannot.refusal?.code], [false, false, 'unsupported']);
  });
});

describe('a collapsed card’s line', () => {
  it('says each state', () => {
    assert.equal(cardSummary(card(site('local'), { local: network() })).key, 'onlyThisComputer');
    assert.deepEqual(cardSummary(card(site('local'), { local: network({ lan: true }) })), { key: 'shareCardLinksOne', vars: { count: 1 } });
    const joined = network({ lan: true, guests: [{ id: 'g', name: 'Gus' }] as ShareView['guests'] });
    assert.equal(cardSummary(card(site('local'), { local: joined })).key, 'shareCardJoinedOne');
    assert.equal(cardSummary(card(site('local'), { refusal: { code: 'unsupported', message: '' } })).key, 'shareCardCannot');
    // With the type's name: why, in the row (the card stays one row).
    assert.deepEqual(cardSummary(card(site('local'), { refusal: { code: 'unsupported', message: '' } }), 'Motion'), { key: 'shareCardCannotType', vars: { type: 'Motion' } });
    assert.equal(cardSummary(card(site('local'), { refusal: { code: 'error', message: 'no' } }), 'Motion').key, 'shareCardCannot');
    assert.equal(cardSummary(card(site('official'), { target: snapshotTarget('official') })).key, 'shareCardSnapshot');
    assert.equal(cardSummary(card(site('official'), { target: snapshotTarget('official', { state: 'working' }) })).key, 'shareCardWorking');
    assert.equal(cardSummary(card(site('official'), { target: snapshotTarget('official', { state: 'failed' }) })).key, 'shareCardFailed');
    assert.equal(cardSummary(card(site('team'), { target: liveTarget('team') })).key, 'shareCardLive');
    assert.equal(cardSummary(card(site('team'), { target: liveTarget('team', { shared: false }) })).key, 'syncOnly');
    assert.equal(cardSummary(card(site('team'), { target: liveTarget('team', { shared: null }) })).key, 'shareUnknown');
    const closed = network({ lan: true, links: { viewer: { on: false } }, guests: [{ id: 'g', active: false }] as ShareView['guests'] });
    assert.deepEqual(cardSummary(card(site('local'), { local: closed })), { key: 'shareCardLinks', vars: { count: 0 } });
    assert.equal(cardSummary(card(site('team', { state: 'offline' }))).key, 'shareCardOffline');
    assert.equal(cardSummary(card(site('team', { state: 'unsupported' }))).key, 'shareCardUnsupported');
    assert.equal(cardSummary(card(site('team', { state: 'signed_out' }))).key, 'shareCardSignedOut');
    assert.equal(cardSummary(card(site('team', { state: 'ready' }))).key, 'shareCardNotShared');
    // Automatic sharing on its way, or failed: said on the unshared card; gone once it is shared.
    assert.equal(cardSummary({ ...card(site('team', { state: 'ready' })), autoShare: { state: 'pending' } } as ShareSiteView).key, 'shareCardAutoPending');
    assert.deepEqual(cardSummary({ ...card(site('team', { state: 'ready' })), autoShare: { state: 'failed', message: 'No room.', code: 'quota_exceeded' } } as ShareSiteView), { key: 'shareCardAutoFailed', vars: { error: 'No room.' } });
    assert.equal(autoShareOf({ ...card(site('team'), { target: liveTarget('team') }), autoShare: { state: 'pending' } } as ShareSiteView), null);
    assert.equal(autoShareOf({ target: null, autoShare: { state: 'odd' } } as never), null);
  });
});

describe('opening a card', () => {
  const ready = site('official', { caps: snapshotCaps, signedIn: ['snapshot'], state: 'ready' });

  it('signed in and offered: opening goes straight to the confirmation of that way', () => {
    assert.equal(sharesNow(card(ready, { offers: ['snapshot'] })), 'snapshot');
    const both = site('team', { caps: bothCaps, signedIn: ['snapshot', 'live'], state: 'ready' });
    const unshared = card(both, { offers: ['snapshot', 'live'] });
    assert.equal(sharesNow(unshared, 'live'), 'live');
    assert.equal(sharesNow(unshared, 'snapshot'), 'snapshot');
  });

  it('it signs in first when this computer is not signed in for the way', () => {
    const out = site('official', { caps: snapshotCaps, signedIn: [], state: 'signed_out' });
    assert.equal(sharesNow(card(out, { offers: ['snapshot'] })), null);
    // Signed in for one way only: the other one asks first.
    const half = site('team', { caps: bothCaps, signedIn: ['snapshot'], state: 'ready' });
    assert.equal(sharesNow(card(half, { offers: ['snapshot', 'live'] }), 'live'), null);
    assert.equal(sharesNow(card(half, { offers: ['snapshot', 'live'] }), 'snapshot'), 'snapshot');
  });

  it('nothing to confirm on a shared card, this network’s, or a site that offers nothing', () => {
    assert.equal(sharesNow(card(ready, { target: snapshotTarget('official'), offers: ['snapshot'] })), null);
    assert.equal(sharesNow(card(site('local'), { local: network(), offers: ['live'] })), null);
    assert.equal(sharesNow(card(ready, { offers: [] })), null);
  });
});

describe('sites turned off', () => {
  const live = { view_url: 'https://team.example/a/board', syncedAt: null, lastSyncAt: null, pending: [], lastError: null, code: null, dataPublish: null };
  it('a share on one is a line under the cards; the site has no card', () => {
    const view: Pick<SharesView, 'lingering'> = {
      lingering: [card(site('official', { enabled: false }), { target: snapshotTarget('official') }), card(site('gone', { enabled: false }))],
    };
    assert.deepEqual(lingeringLines(view), [{ site: 'official', name: 'Open Artifacts', url: 'https://official.example/s/abc', sync: 'snapshot' }]);
  });

  it('the Share button counts the cards shared and the lingering ones, in order', () => {
    const view = {
      sites: [card(site('local'), { target: liveTarget('local') }), card(site('team'), { target: liveTarget('team', { url: 'https://team.example/s/secret' }), live }), card(site('other'))],
      lingering: [card(site('official', { enabled: false }), { target: snapshotTarget('official') })],
    };
    assert.deepEqual(sharePlaces({ view }).map((p) => [p.site, p.name, p.url]), [
      ['local', '', null],
      ['team', 'team', 'https://team.example/a/board'],
      ['official', 'Open Artifacts', 'https://official.example/s/abc'],
    ]);
    // Before the panel reads them: the library's summaries, else the older marks.
    assert.deepEqual(sharePlaces({ summaries: [{ site: 'local', sync: 'live', url: null, access: 'link', state: 'on' }] }).map((p) => p.site), ['local']);
    assert.deepEqual(sharePlaces({ network: true, webShareUrl: 'https://open-artifacts.ai/s/x' }).map((p) => p.site), ['local', 'official']);
  });

  it('leaves out sync-only and unknown targets, and never offers an invitation for a disabled site', () => {
    const sync = liveTarget('private', { shared: false });
    const offline = liveTarget('team', { shared: null, url: 'https://team.example/s/secret' });
    const view = {
      sites: [card(site('private'), { target: sync })],
      lingering: [card(site('team', { enabled: false }), { target: offline, live })],
    };
    assert.deepEqual(sharePlaces({ view }), []);
    assert.deepEqual(sharePlaces({ summaries: [sync, offline] }), []);
    assert.equal(lingeringLines(view)[0]!.url, live.view_url);
  });
});

describe('a live share’s sync', () => {
  const detail = { view_url: 'https://team.example/a/board', syncedAt: '2026-12-01T00:00:00Z', lastSyncAt: '2026-12-02T00:00:00Z', pending: [], lastError: null, code: null, dataPublish: null };
  const ready = site('team', { caps: liveCaps, signedIn: ['live'], state: 'ready' });
  it('up to date, waiting, failed, offline, signed out', () => {
    assert.deepEqual(liveSync(ready, detail), { kind: 'in_sync', at: '2026-12-02T00:00:00Z' });
    assert.deepEqual(liveSync(ready, { ...detail, pending: ['a.json'] }), { kind: 'waiting', count: 1 });
    assert.deepEqual(liveSync(ready, { ...detail, lastError: 'boom', code: 'error' }), { kind: 'failed', error: 'boom', count: 0 });
    assert.equal(liveSync(ready, { ...detail, lastError: 'gone', code: 'unreachable' }).kind, 'offline');
    assert.equal(liveSync({ ...ready, state: 'offline' }, detail).kind, 'offline');
    assert.equal(liveSync({ ...ready, signedIn: [] }, detail).kind, 'signed_out');
  });
});

describe('an older daemon', () => {
  it('a 404 for the route itself, not for an unknown artifact', () => {
    assert.equal(sharesRouteMissing({ code: 'not_found', status: 404, message: 'No /api/open-artifacts.shares.' }), true);
    assert.equal(sharesRouteMissing({ code: 'not_found', status: 404, message: 'No artifact board.' }), false);
    assert.equal(sharesRouteMissing({ code: 'error', status: 500, message: 'No /api/open-artifacts.shares.' }), false);
  });
});

describe('the calm panel', () => {
  const sites = (...cards: ShareSiteView[]): Pick<SharesView, 'sites'> => ({ sites: cards });
  it('an unshared card: no access or link rows, one locked line instead', () => {
    const caps: SiteCaps = { ...snapshotCaps, upcoming: { roles: ['commenter'] }, upgrade: { roles: ['editor'], url: 'https://official.example/plans' } };
    const ready = site('official', { caps, signedIn: ['snapshot'], state: 'ready' });
    const unshared = card(ready, { offers: ['snapshot'] });
    const blocks = blocksOf(unshared);
    assert.deepEqual([blocks.access, blocks.links, blocks.people], [false, false, false]);
    assert.deepEqual(lockedLine(unshared, 'snapshot'), [
      { standing: 'upgrade', roles: ['editor'], people: false, url: 'https://official.example/plans' },
      { standing: 'upcoming', roles: ['commenter'], people: false, url: null },
    ]);
    // Comment and edit, both paid: one part, the roles in order.
    const paid: SiteCaps = { ...snapshotCaps, upgrade: { roles: ['commenter', 'editor'], url: 'https://official.example/plans' } };
    const part = lockedLine(card(site('official', { caps: paid })), 'snapshot');
    assert.equal(part.length, 1);
    assert.deepEqual(lockedWords(part[0]!), ['lockComment', 'lockEdit']);
    assert.equal(joinWords(['Comment', 'Edit'], ' and ', ', '), 'Comment and edit');
    assert.equal(joinWords(['View', 'Comment', 'Edit'], ' and ', ', '), 'View, comment and edit');
    assert.equal(joinWords(['评论', '编辑'], '和', '、', false), '评论和编辑');
    assert.equal(joinWords([], ' and ', ', '), '');
    // Nothing locked: no line. This network: never.
    assert.deepEqual(lockedLine(card(site('official', { caps: snapshotCaps })), 'snapshot'), []);
    assert.deepEqual(lockedLine(card(site('local')), 'live'), []);
    // Locked only because live as a whole is: said by the choice of the two ways, not again.
    const liveLocked: SiteCaps = { ...snapshotCaps, upgrade: { live: true, url: 'https://official.example/plans' } };
    assert.equal(lockedLine(card(site('official', { caps: liveLocked })), 'snapshot', true).length, 0);
    assert.equal(lockedLine(card(site('official', { caps: liveLocked })), 'snapshot', false)[0]?.standing, 'upgrade');
  });
});

describe('a site that offers both ways', () => {
  it('the two options, live greyed with why when it is locked', () => {
    assert.deepEqual(syncOptions(card(site('official', { caps: bothCaps })))?.map((o) => [o.sync, o.usable]), [['snapshot', true], ['live', true]]);
    const paid = syncOptions(card(site('official', { caps: { ...snapshotCaps, upgrade: { live: true, url: 'https://official.example/plans' } } })));
    assert.deepEqual(paid?.map((o) => [o.sync, o.standing, o.reason, o.upgradeUrl]), [
      ['snapshot', 'available', null, null],
      ['live', 'upgrade', 'sharePaid', 'https://official.example/plans'],
    ]);
    const soon = syncOptions(card(site('official', { caps: { ...snapshotCaps, upcoming: { live: true } } })));
    assert.deepEqual(soon?.map((o) => [o.sync, o.reason]), [['snapshot', null], ['live', 'shareSoon']]);
    // One way only, nothing named of the other: no choice.
    assert.equal(syncOptions(card(site('official', { caps: snapshotCaps }))), null);
  });

  it('signing in for live is a second approval at the Link endpoint, said when signed in for snapshots only', () => {
    const half = site('official', { caps: bothCaps, signedIn: ['snapshot'], liveUrl: 'https://app.official.example' });
    assert.deepEqual(signInNeed(half, 'live'), { url: 'https://app.official.example', second: true });
    assert.deepEqual(signInNeed(half, 'snapshot'), { url: 'https://official.example', second: false });
    assert.deepEqual(signInNeed({ ...half, signedIn: [] }, 'live'), { url: 'https://app.official.example', second: false });
    assert.deepEqual(signInNeed({ ...half, liveUrl: undefined }, 'live').url, 'https://official.example');
  });

  it('who it is signed in as: one line, or one per way when they differ', () => {
    assert.deepEqual(accountLines({ account: { name: 'Pat' }, accounts: { snapshot: { name: 'Pat' }, live: { name: 'Kim' } } }), [
      { sync: 'snapshot', name: 'Pat' },
      { sync: 'live', name: 'Kim' },
    ]);
    assert.deepEqual(accountLines({ account: { name: 'Pat' }, accounts: { snapshot: { name: 'Pat' }, live: { name: 'Pat' } } }), [{ sync: null, name: 'Pat' }]);
    assert.deepEqual(accountLines({ account: { name: '', email: 'pat@example.com' } }), [{ sync: null, name: 'pat@example.com' }]);
    assert.deepEqual(accountLines({ account: null }), []);
  });
});

describe('turning a share into the other way', () => {
  it('to live: the original, the redirect, and who can open it', () => {
    const text = convertText({ from: 'snapshot', to: 'live', url: 'https://s.example/a/abc' }, 'Official');
    assert.equal(text.title, 'convertLiveTitle');
    assert.equal(text.ok, 'convertLiveOk');
    assert.deepEqual(text.lines, [
      { key: 'convertLiveOriginal', vars: { site: 'Official' } },
      { key: 'convertLiveRedirect', vars: { url: 'https://s.example/a/abc' } },
      { key: 'convertLiveGuests' },
    ]);
    const members = convertText({ from: 'snapshot', to: 'live', url: 'https://s.example/a/abc', guests: false }, 'Official');
    assert.deepEqual(members.lines[2], { key: 'convertLiveSignIn', vars: { site: 'Official' } });
  });

  it('back to a snapshot: the latest first, the link, what stops', () => {
    const text = convertText({ from: 'live', to: 'snapshot', url: 'https://s.example/a/abc' }, 'Official');
    assert.equal(text.title, 'convertSnapshotTitle');
    assert.deepEqual(text.lines.map((line) => line.key), ['convertSnapshotLatest', 'convertSnapshotLink', 'convertSnapshotStops']);
    assert.deepEqual(text.lines[1], { key: 'convertSnapshotLink', vars: { url: 'https://s.example/a/abc' } });
    // Never a snapshot there before: a new link.
    assert.deepEqual(convertText({ from: 'live', to: 'snapshot', url: 'https://app.example/a/x' }, 'Official', true).lines[1], { key: 'convertSnapshotNewLink' });
  });

  it('upgrade_required offers Upgrade at its address; scope_missing, signing in again; others nothing', () => {
    assert.deepEqual(failureAction({ code: 'upgrade_required', current: { url: 'https://official.example/plans' } }), { kind: 'upgrade', url: 'https://official.example/plans' });
    assert.deepEqual(failureAction({ code: 'upgrade_required', current: { url: null } }), { kind: 'upgrade', url: null });
    assert.deepEqual(failureAction({ code: 'scope_missing' }), { kind: 'reconnect' });
    assert.equal(failureAction({ code: 'forbidden' }), null);
  });
});

describe('live shares that only people signed in can open', () => {
  it('general access “link” reads “Anyone signed in with the link”', () => {
    const live = site('official', { caps: { live: { ...liveCaps.live!, guests: false } } });
    assert.equal(signedInOnly(card(live, { target: liveTarget('official', { guests: false }) }), 'live'), true);
    assert.equal(signedInOnly(card(live, { target: liveTarget('official', { guests: true }) }), 'live'), false);
    // Before it is shared: the site's caps.
    assert.equal(signedInOnly(card(live), 'live'), true);
    assert.equal(signedInOnly(card(site('official', { caps: liveCaps })), 'live'), false);
    // A snapshot, this network: never.
    assert.equal(signedInOnly(card(live, { target: snapshotTarget('official') }), 'snapshot'), false);
    assert.equal(signedInOnly(card(site('local')), 'live'), false);
    assert.deepEqual(accessWords('link', true), { name: 'accessLinkSignedIn', note: 'accessLinkSignedInSub' });
    assert.deepEqual(accessWords('link', false), { name: 'accessLink', note: 'accessLinkSub' });
    assert.deepEqual(accessWords('public', true), { name: 'accessPublic', note: 'accessPublicSub' });
  });
});

describe('where turning a share into the other way stopped', () => {
  it("names the step it stopped at and those done before, from the refusal's current", () => {
    assert.deepEqual(convertStopped({ step: 'pull', done: [] }, 'Offline.'), { key: 'convertStoppedAt', vars: { step: 'convertStepPull', done: '', error: 'Offline.' } });
    assert.deepEqual(convertStopped({ step: 'redirect', done: ['publish'] }, 'No.'), { key: 'convertStoppedAfter', vars: { step: 'convertStepRedirect', done: 'convertStepPublish', error: 'No.' } });
    assert.equal(convertStopped({ step: 'something_new' }, 'x'), null);
    assert.equal(convertStopped(undefined, 'x'), null);
  });
});

describe('an artifact in shared folders, on its card', () => {
  const two = [
    { id: 'fld_aaaaaaaaaaaa', name: 'Harbour' },
    { id: 'fld_bbbbbbbbbbbb', name: 'Ferries' },
  ];
  it('“In the folder <name>”, and how many more, live or a snapshot', () => {
    assert.deepEqual(folderLine(snapshotTarget('official', { folders: two })), { id: 'fld_aaaaaaaaaaaa', name: 'Harbour', more: 1 });
    assert.deepEqual(folderLine(liveTarget('official', { folders: two.slice(1) })), { id: 'fld_bbbbbbbbbbbb', name: 'Ferries', more: 0 });
    assert.equal(folderLine(snapshotTarget('official')), null);
    assert.equal(folderLine(snapshotTarget('official', { folders: [] })), null);
    assert.equal(folderLine(null), null);
  });

  it('the own-link switch, and what Stop sharing offers', () => {
    const member = snapshotTarget('official', { folders: two });
    assert.equal(ownLink(member), true);
    assert.equal(ownLink({ ...member, visibility: 'link' }), true);
    assert.equal(ownLink({ ...member, visibility: 'folder' }), false);
    assert.equal(ownLink(snapshotTarget('official')), null);
    // Live has no link to take away by itself: no switch, and stopping stops everywhere.
    assert.equal(ownLink(liveTarget('official', { folders: two })), null);
    assert.deepEqual(stopChoices(liveTarget('official', { folders: two })), ['everywhere']);
    assert.deepEqual(stopChoices(member), ['everywhere', 'keep']);
    // Reached only through its folders: there is no link of its own to take away.
    assert.deepEqual(stopChoices({ ...member, visibility: 'folder' }), ['everywhere']);
    assert.deepEqual(stopChoices(snapshotTarget('official')), ['everywhere']);
    assert.deepEqual(stopChoices(null), []);
  });
});
