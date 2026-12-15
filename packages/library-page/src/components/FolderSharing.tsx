/**
 * A folder's sharing, on this computer's library: one card per site that takes folders, modelled on Settings → Sharing's
 * rows. Not shared: Share… asks first, from `folders.share.facts` (what is uploaded or published, what is used as it is,
 * what is left out and why, who can open it, copies and automatic updates, the account's share places, the site's
 * terms), signing this computer in there first when it is not. While it is sent the card shows how far it got, from the
 * daemon's `folders/progress` events. Shared: its link, whether the copy there is behind and by what, the artifacts not
 * sent yet with Send now, what a send could not take and why, what is left out (with Share with the folder), automatic
 * updates and copies, a live folder's access and people where the site lets this computer change them, and Stop sharing
 * (asked first). A share the site ended says why, with Share again.
 */
import type {
  FolderGeneralAccess,
  FolderShareFacts,
  FolderShareRequest,
  FolderShareStatus,
  FolderShareView,
  ShareRole,
  SiteSignInStart,
  SitesView,
  SiteView,
  SyncMode,
} from '@openartifactsai/protocol';
import { folderSyncModesOf, viewerInvite } from '@openartifactsai/protocol';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { SettingsApi } from '../api.ts';
import { usePageEnv } from '../env.tsx';
import {
  accessKey,
  behindText,
  choiceLabel,
  failureLines,
  folderSiteCards,
  leftOutReason,
  linkRoleChange,
  liveAccessChoices,
  liveRoleChoices,
  parseEmails,
  placesOf,
  sharesByEmail,
  shareCardState,
  sizeText,
  uploadBytes,
  type ShareCardState,
} from '../folder-sharing.ts';
import { folderLabel } from '../folders.ts';
import type { Translate } from '../i18n.ts';
import type { PageFolder } from '../library/routes.ts';
import { Icon, ICON } from '../look.tsx';
import { siteHost } from '../settings/logic/sharing.ts';
import { SettingsButton, SettingsNote, SettingsRow, SettingsSegmented, SettingsSelect, SettingsSwitch } from '../settings/primitives.tsx';
import { Loading, errorText, whenText } from '../settings/shared.tsx';
import { ApprovalBox, waitForApproval, type SignIn } from '../settings/SharingSection.tsx';
import { usePage } from '../store.ts';
import { useNow } from '../time.ts';
import { Dialog } from './Dialog.tsx';

type LiveView = NonNullable<FolderShareStatus['live']>[string];
type SharingChange = Omit<FolderShareRequest, 'id'>;
/** What a card is doing now, started from this dialog. */
type Busy = 'share' | 'update' | 'settings' | 'stop';

/** The folder routes and the settings routes the dialog uses. */
function useRoutes(): { call: <T>(route: Parameters<NonNullable<NonNullable<ReturnType<typeof usePageEnv>['api']['folders']>['call']>>[0], init?: { query?: Record<string, string>; body?: unknown }) => Promise<T>; settings: SettingsApi | undefined } {
  const { api, settings } = usePageEnv();
  const folders = api.folders;
  const call = useCallback(
    <T,>(route: Parameters<NonNullable<NonNullable<typeof folders>['call']>>[0], init?: { query?: Record<string, string>; body?: unknown }): Promise<T> =>
      folders?.call ? (folders.call(route, init) as Promise<T>) : Promise.reject(new Error('This library does not share folders.')),
    [folders],
  );
  return { call, settings };
}

/** The name of an artifact or a subfolder of the library, by id. */
function useNameOf(t: Translate): (id: string) => string {
  const artifacts = usePage((s) => s.artifacts);
  const folders = usePage((s) => s.folders);
  return useMemo(() => {
    const names = new Map<string, string>();
    for (const artifact of artifacts) names.set(artifact.id, artifact.title);
    for (const folder of folders) names.set(folder.id, folderLabel(folder, t));
    return (id: string) => names.get(id) ?? id;
  }, [artifacts, folders, t]);
}

/** Who can open a live folder: the general access choices and, past restricted, the role its link gives. */
function AccessPickers({ t, site, access, role, disabled, onAccess, onRole }: { t: Translate; site: SiteView; access: FolderGeneralAccess; role?: ShareRole; disabled?: boolean; onAccess(next: FolderGeneralAccess): void; onRole?(next: ShareRole): void }) {
  const accesses = liveAccessChoices(site);
  const roles = liveRoleChoices(site);
  const upgrade = site.caps.upgrade?.url && [...accesses, ...roles].some((choice) => choice.standing === 'upgrade') ? site.caps.upgrade.url : '';
  return (
    <>
      <SettingsRow label={t('fs.access')} labelId={`oa-fs-access-${site.id}`}>
        <SettingsSelect
          aria-labelledby={`oa-fs-access-${site.id}`}
          data-testid="folder-share-access"
          value={access}
          disabled={disabled}
          options={accesses.map((choice) => ({ value: choice.value, label: choiceLabel(t, t(accessKey(choice.value, site)), choice.standing), disabled: choice.standing !== 'available' }))}
          onChange={(next) => onAccess(next as FolderGeneralAccess)}
        />
      </SettingsRow>
      {access !== 'restricted' && role && onRole && roles.length > 1 && (
        <SettingsRow label={t('fs.linkRole')} labelId={`oa-fs-role-${site.id}`}>
          <SettingsSelect
            aria-labelledby={`oa-fs-role-${site.id}`}
            data-testid="folder-share-role"
            value={role}
            disabled={disabled}
            options={roles.map((choice) => ({ value: choice.value, label: choiceLabel(t, t(`fs.role.${choice.value}`), choice.standing), disabled: choice.standing !== 'available' }))}
            onChange={(next) => onRole(next as ShareRole)}
          />
        </SettingsRow>
      )}
      {upgrade && (
        <SettingsRow
          detail={
            <a className="oa-set-ext" href={upgrade} target="_blank" rel="noopener noreferrer" data-testid="folder-share-upgrade">
              {t('fs.lock.upgrade')}
              <Icon d={ICON.external} size={12} />
            </a>
          }
        />
      )}
    </>
  );
}

/**
 * A live folder's sharing on its site, where the site lets this computer change it (`manage: 'here'`): general access,
 * the role of its link, and the people it is shared with by email where the site allows it. Elsewhere, where it is
 * changed.
 */
function LiveSharing({ t, site, view, busy, onChange }: { t: Translate; site: SiteView; view: LiveView | undefined; busy: boolean; onChange(sharing: SharingChange): void }) {
  const [text, setText] = useState('');
  const [invalid, setInvalid] = useState('');
  const [newRole, setNewRole] = useState<ShareRole>('viewer');
  const copyUrl = usePage((s) => s.copyUrl);
  const cloud = view?.sharing?.cloud;
  if (!view || view.manage !== 'here' || !cloud) {
    return (
      <SettingsRow
        detail={
          <p className="oa-set-hint" data-testid="folder-share-manage" data-manage={view?.manage ?? 'site'}>
            {view?.manage === 'reconnect' ? t('fs.manageReconnect', { site: site.name }) : t('fs.manageSite', { site: site.name })}
          </p>
        }
      />
    );
  }
  const sharing = view.sharing as FolderShareView;
  const add = () => {
    const parsed = parseEmails(text);
    if (parsed.invalid.length) {
      setInvalid(t('fs.peopleInvalid', { entries: parsed.invalid.join(', ') }));
      return;
    }
    if (!parsed.emails.length) return;
    setInvalid('');
    setText('');
    onChange({ members: Object.fromEntries(parsed.emails.map((address) => [`email:${address}`, newRole])) });
    setNewRole('viewer');
  };
  const members = cloud.members;
  const allowEmail = sharesByEmail(site, sharing);
  // The link ceiling applies to invitations. Named members use the site's member roles.
  const options = (['viewer', 'commenter', 'editor'] as const).map((value) => ({ value, label: t(`fs.role.${value}`) }));
  return (
    <div data-testid="folder-share-live" data-access={cloud.access}>
      <AccessPickers
        t={t}
        site={site}
        access={cloud.access}
        disabled={busy}
        onAccess={(access) => onChange(access === 'link' ? { access, ...linkRoleChange(site, 'viewer') } : { access })}
      />
      {cloud.access === 'link' && (
        <>
          <p className="oa-set-hint">{t('fs.inviteHint')}</p>
          {liveRoleChoices(site).map(({ value: level, standing }) => {
            const link = sharing.links[level];
            if (!link || standing !== 'available') return null;
            const labelId = `oa-fs-link-${site.id}-${level}`;
            const url = link.on && link.url;
            return (
              <SettingsRow key={level} label={t(`fs.role.${level}`)} labelId={labelId}>
                {url && level !== 'viewer' && (
                  <SettingsButton disabled={busy} data-testid={`folder-share-invite-${level}`} onClick={() => void copyUrl(url)}>
                    {t('fs.copyRole', { role: t(`fs.role.${level}`) })}
                  </SettingsButton>
                )}
                <SettingsSwitch checked={link.on} disabled={busy} aria-labelledby={labelId} data-testid={`folder-share-link-${level}`}
                  onChange={(on) => onChange({ links: { [level]: on } })} />
              </SettingsRow>
            );
          })}
        </>
      )}
      {(allowEmail || members.length > 0) && (
        <SettingsRow
          label={t('fs.people')}
          detail={
            <div data-testid="folder-share-people">
              {members.length === 0 ? (
                <p className="oa-set-hint">{t('fs.peopleNone')}</p>
              ) : (
                <ul className="oa-fs-reasons">
                  {members.map((member) => (
                    <li key={member.id} data-member={member.id}>
                      <span className="oa-fs-reason-title">{member.label}</span>
                      {member.pending && <span className="oa-set-muted"> · {t('fs.peoplePending')}</span>}{' '}
                      {(member.kind === 'domain' || member.kind === 'group') && <span className="oa-set-muted"> · {t(`fs.${member.kind}`)}</span>}
                      {member.inactive ? <span className="oa-set-muted"> · {t('fs.inactive')}</span> : (
                        <SettingsSelect
                          aria-label={t('fs.memberRole', { name: member.label })}
                          data-testid="folder-share-member-role"
                          value={member.role}
                          disabled={busy}
                          options={options}
                          onChange={(next) => onChange({ members: { [member.id]: next as ShareRole } })}
                        />
                      )}
                      <button type="button" className="oa-fs-link-btn" data-testid="folder-share-people-remove" disabled={busy} onClick={() => onChange({ members: { [member.id]: null } })}>
                        {t('fs.peopleRemove')}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              {allowEmail && (
                <form
                  className="oa-fs-people-add"
                  onSubmit={(event) => {
                    event.preventDefault();
                    add();
                  }}
                >
                  <input
                    className="oa-set-input"
                    type="text"
                    inputMode="email"
                    data-testid="folder-share-people-field"
                    placeholder={t('fs.peoplePlaceholder')}
                    aria-label={t('fs.peoplePlaceholder')}
                    value={text}
                    disabled={busy}
                    onChange={(event) => {
                      setText(event.target.value);
                      setInvalid('');
                    }}
                  />
                  <SettingsSelect
                    aria-label={t('fs.newRole')}
                    data-testid="folder-share-new-role"
                    disabled={busy}
                    options={options}
                    value={newRole}
                    onChange={(next) => setNewRole(next as ShareRole)}
                  />
                  <SettingsButton type="submit" data-testid="folder-share-people-add" disabled={busy || !text.trim()}>
                    {t('fs.peopleAdd')}
                  </SettingsButton>
                </form>
              )}
              {invalid && (
                <SettingsNote tone="danger" data-testid="folder-share-people-error">
                  {invalid}
                </SettingsNote>
              )}
            </div>
          }
        />
      )}
    </div>
  );
}

/** A list of artifacts (or subfolders) by name. */
function NameList({ ids, nameOf }: { ids: readonly string[]; nameOf(id: string): string }) {
  return (
    <ul className="oa-fs-reasons">
      {ids.map((id) => (
        <li key={id} data-item={id}>
          {nameOf(id)}
        </li>
      ))}
    </ul>
  );
}

/** The confirmation before sharing to a site: the facts, signing in, how it is shared, and who can open it. */
function ConfirmDialog({ t, folder, site, onClose, onShare }: { t: Translate; folder: PageFolder; site: SiteView; onClose(): void; onShare(body: Record<string, unknown>): void }) {
  const { call, settings } = useRoutes();
  const nameOf = useNameOf(t);
  const lang = t('time.locale');
  const modes = folderSyncModesOf(site.caps);
  const [sync, setSync] = useState<SyncMode | null>(null);
  const [facts, setFacts] = useState<FolderShareFacts | null>(null);
  const [error, setError] = useState('');
  const [copies, setCopies] = useState(true);
  const [auto, setAuto] = useState(false);
  const [access, setAccess] = useState<FolderGeneralAccess | null>(null);
  const [role, setRole] = useState<ShareRole>('viewer');
  const [signIn, setSignIn] = useState<SignIn | null>(null);
  const [signInError, setSignInError] = useState('');
  const alive = useRef(true);
  const flow = useRef<string | null>(null);
  const confirm = useRef<HTMLButtonElement>(null);
  // Only the last read counts: the answer for the way picked first may come after the one for the way picked since.
  const asked = useRef(0);
  const read = useCallback(async () => {
    const run = ++asked.current;
    setError('');
    try {
      const out = await call<FolderShareFacts>('folders.share.facts', { query: { id: folder.id, site: site.id, ...(sync ? { sync } : {}) } });
      if (alive.current && run === asked.current) setFacts(out);
    } catch (failure) {
      if (alive.current && run === asked.current) setError(errorText(failure));
    }
  }, [call, folder.id, site.id, sync]);
  useEffect(() => {
    alive.current = true;
    void read();
  }, [read]);
  useEffect(
    () => () => {
      alive.current = false;
      if (flow.current) void settings?.call('sites.add.cancel', { body: { site: flow.current } }).catch(() => undefined);
    },
    [settings],
  );
  const ready = !!facts && facts.can_share && facts.signedIn && !signIn;
  useEffect(() => {
    if (ready) confirm.current?.focus();
  }, [ready]);
  const startSignIn = async () => {
    if (!settings) return;
    setSignInError('');
    try {
      const started = await settings.call<SiteSignInStart>('sites.signin', { body: { site: site.id, ...(facts?.sync ? { sync: facts.sync } : {}) } });
      flow.current = started.site;
      setSignIn({ ...started, opened: false });
      const out = await waitForApproval((route, body) => settings.call(route, { body }), started.site, () => alive.current && flow.current === started.site);
      if (out === 'done' && alive.current) {
        flow.current = null;
        setSignIn(null);
        await read();
      }
    } catch (failure) {
      if (alive.current) {
        flow.current = null;
        setSignIn(null);
        setSignInError(errorText(failure));
      }
    }
  };
  const cancelSignIn = () => {
    const at = flow.current;
    flow.current = null;
    setSignIn(null);
    if (at) void settings?.call('sites.add.cancel', { body: { site: at } }).catch(() => undefined);
  };
  const name = folderLabel(folder, t);
  const title = t('fs.ask', { name, site: site.name });
  const live = facts?.sync === 'live';
  // A live share's general access: the link where the site offers it, else the first it offers.
  const accesses = liveAccessChoices(site).filter((choice) => choice.standing === 'available');
  const chosen = access ?? (accesses.some((choice) => choice.value === 'link') ? 'link' : (accesses[0]?.value ?? 'restricted'));
  const places = facts ? placesOf(facts) : null;
  const refusal = facts?.refusal;
  const publishes = facts?.publishes ?? [];
  const signedInOnly = facts?.guests === false || !!site.caps.snapshot?.folders?.sign_in;
  return (
    <Dialog label={title} onClose={onClose} wide testId="folder-share-confirm-dialog">
      <h2>{title}</h2>
      {modes.length > 1 && (
        <SettingsSegmented
          data-testid="folder-share-sync"
          aria-label={t('fs.how')}
          value={sync ?? facts?.sync ?? modes[0]!}
          options={modes.map((mode) => ({ value: mode, label: t(mode === 'live' ? 'fs.live' : 'fs.snapshot') }))}
          onChange={(next) => {
            setFacts(null);
            setAuto(false);
            setSync(next);
          }}
        />
      )}
      {!facts ? (
        error ? (
          <SettingsNote tone="danger">{t('fs.failed', { error })}</SettingsNote>
        ) : (
          <p className="oa-fs-status" role="status">
            <span className="oa-spinner" aria-hidden="true" />
            {t('fs.reading')}
          </p>
        )
      ) : (
        <div className="oa-fs-facts" data-testid="folder-share-facts" data-sync={facts.sync} data-can-share={String(facts.can_share)}>
          {!facts.signedIn && (
            <div className="oa-fs-signin" data-testid="folder-share-signin">
              <p>{t('fs.signIn', { site: site.name })}</p>
              {signIn ? (
                <ApprovalBox signIn={signIn} host={siteHost(site)} t={t} onCancel={cancelSignIn} />
              ) : (
                <div>
                  <SettingsButton variant="primary" data-testid="folder-share-signin-start" disabled={!settings} onClick={() => void startSignIn()}>
                    {t('sharingSignIn')}
                  </SettingsButton>
                </div>
              )}
              {signInError && <SettingsNote tone="danger">{t('sharingCouldNotSignIn', { error: signInError })}</SettingsNote>}
            </div>
          )}
          {live ? (
            <>
              {publishes.length > 0 && (
                <div data-testid="folder-share-publishes">
                  <p>{t('fs.publishes', { site: site.name })}</p>
                  <NameList ids={publishes} nameOf={nameOf} />
                </div>
              )}
              {facts.reused.length > 0 && (
                <div data-testid="folder-share-reused">
                  <p>{t('fs.liveReused', { site: site.name })}</p>
                  <NameList ids={facts.reused} nameOf={nameOf} />
                </div>
              )}
            </>
          ) : (
            <p data-testid="folder-share-uploads" data-count={facts.uploads.length}>
              {facts.uploads.length === 0
                ? t('fs.uploadsNone', { site: site.name })
                : facts.uploads.length === 1
                  ? t('fs.uploadsOne', { size: sizeText(uploadBytes(facts), lang) })
                  : t('fs.uploads', { count: String(facts.uploads.length), size: sizeText(uploadBytes(facts), lang) })}
              {facts.reused.length > 0 && ` ${facts.reused.length === 1 ? t('fs.reusedOne', { site: site.name }) : t('fs.reused', { count: String(facts.reused.length), site: site.name })}`}
            </p>
          )}
          {facts.folders > 0 && <p data-testid="folder-share-subfolders">{facts.folders === 1 ? t('fs.subfolderOne') : t('fs.subfolders', { count: String(facts.folders) })}</p>}
          {facts.skipped.length > 0 && (
            <div data-testid="folder-share-skipped">
              <p>{t('fs.skipped')}</p>
              <ul className="oa-fs-reasons">
                {facts.skipped.map((skip) => (
                  <li key={skip.item} data-item={skip.item} data-code={skip.code}>
                    <span className="oa-fs-reason-title">{nameOf(skip.item)}</span> — {leftOutReason(t, skip.code, skip.message)}
                  </li>
                ))}
              </ul>
            </div>
          )}
          {live ? (
            <>
              <p data-testid="folder-share-who">{t('fs.liveWho', { site: site.name })}</p>
              <div className="oa-set-card oa-fs-options" data-testid="folder-share-live-options">
                <AccessPickers t={t} site={site} access={chosen} role={role} onAccess={setAccess} onRole={setRole} />
                <SettingsRow label={t('fs.auto')} labelId="oa-fs-live-auto" hint={t('fs.liveAutoHint')}>
                  <SettingsSwitch checked={auto} aria-labelledby="oa-fs-live-auto" data-testid="folder-share-auto" onChange={setAuto} />
                </SettingsRow>
              </div>
            </>
          ) : (
            <>
              <p data-testid="folder-share-link">{signedInOnly ? t('fs.linkSignedIn', { site: site.name }) : t('fs.link')}</p>
              <div className="oa-set-card oa-fs-options">
                {site.caps.snapshot?.copy !== false && (
                  <SettingsRow label={t('fs.copies')} labelId="oa-fs-share-copies" hint={t('fs.copiesHint')}>
                    <SettingsSwitch checked={copies} aria-labelledby="oa-fs-share-copies" data-testid="folder-share-copies" onChange={setCopies} />
                  </SettingsRow>
                )}
                <SettingsRow label={t('fs.auto')} labelId="oa-fs-share-auto" hint={t('fs.autoHint')}>
                  <SettingsSwitch checked={auto} aria-labelledby="oa-fs-share-auto" data-testid="folder-share-auto" onChange={setAuto} />
                </SettingsRow>
              </div>
            </>
          )}
          {!live && places && facts.signedIn && (
            <p data-testid="folder-share-places" {...(!places.fits ? { 'data-kind': 'error' } : {})}>
              {!places.fits
                ? t('fs.placesOver', { needed: String(places.needed), left: String(places.left ?? 0) })
                : places.left === null
                  ? t('fs.placesUnknown', { needed: String(places.needed), site: site.name })
                  : t('fs.places', { needed: String(places.needed), site: site.name, after: String(places.after ?? 0) })}
            </p>
          )}
          {refusal && !(refusal.code === 'quota_exceeded' && places && !places.fits) && (
            <SettingsNote tone="danger" data-testid="folder-share-refusal" data-code={refusal.code}>
              {refusal.message}
            </SettingsNote>
          )}
          {(facts.terms_url || facts.privacy_url) && (
            <p className="oa-set-links">
              {facts.terms_url && (
                <a className="oa-set-ext" href={facts.terms_url} target="_blank" rel="noopener noreferrer" data-testid="folder-share-terms">
                  {t('sharingTerms')}
                  <Icon d={ICON.external} size={12} />
                </a>
              )}
              {facts.privacy_url && (
                <a className="oa-set-ext" href={facts.privacy_url} target="_blank" rel="noopener noreferrer">
                  {t('sharingPrivacy')}
                  <Icon d={ICON.external} size={12} />
                </a>
              )}
            </p>
          )}
        </div>
      )}
      <div className="oa-dialog-actions">
        <button type="button" className="oa-btn" onClick={onClose}>
          {t('dialog.cancel')}
        </button>
        <button
          ref={confirm}
          type="button"
          className="oa-btn"
          data-primary="true"
          data-testid="folder-share-confirm"
          disabled={!ready}
          onClick={() => onShare(live ? { sync: 'live', auto, access: chosen, ...(chosen !== 'restricted' ? { role } : {}) } : { sync: 'snapshot', allow_copy: copies, auto })}
        >
          {t('fs.confirm')}
        </button>
      </div>
    </Dialog>
  );
}

/** A send under way: a bar and where it is. */
function Progress({ t, state }: { t: Translate; state: Extract<ShareCardState, { kind: 'working' }> }) {
  const { progress } = state;
  const total = Math.max(progress.artifacts_total, 1);
  const done = progress.phase === 'listing' ? total : progress.artifacts_done;
  return (
    <div className="oa-fs-progress" role="status" data-testid="folder-share-progress" data-phase={progress.phase}>
      <span className="oa-fs-bar" aria-hidden="true">
        <span style={{ width: `${Math.round((done / total) * 100)}%` }} />
      </span>
      <span className="oa-set-hint">
        {progress.phase === 'listing' ? t('fs.listing') : t('fs.uploading', { done: String(Math.min(progress.artifacts_done + 1, progress.artifacts_total)), total: String(progress.artifacts_total) })}
      </span>
    </div>
  );
}

/** One site's card. */
function SiteCard({
  t,
  folder,
  site,
  live,
  busy,
  error,
  onShare,
  onUpdate,
  onSettings,
  onInclude,
  onStop,
}: {
  t: Translate;
  folder: PageFolder;
  site: SiteView;
  live: LiveView | undefined;
  busy: Busy | null;
  error: string;
  onShare(): void;
  onUpdate(): void;
  onSettings(change: { auto?: boolean; allow_copy?: boolean; sharing?: SharingChange }): void;
  onInclude(id: string): void;
  onStop(): void;
}) {
  const lang = t('time.locale');
  const now = useNow();
  const nameOf = useNameOf(t);
  const copyUrl = usePage((s) => s.copyUrl);
  const progress = usePage((s) => s.shareProgress[folder.id]?.[site.id]);
  const state = shareCardState(folder, site.id, progress);
  const host = siteHost(site);
  const labelId = `oa-fs-site-${site.id}`;
  const head = (
    <>
      <span>{site.name}</span>
      {host && <span className="oa-set-muted"> {host}</span>}
    </>
  );
  const errorNote = error ? (
    <SettingsNote tone="danger" data-testid="folder-share-error">
      {error}
    </SettingsNote>
  ) : null;
  if (state.kind === 'off' || state.kind === 'ended') {
    const ended = state.kind === 'ended' ? state.ended : null;
    return (
      <div className="oa-set-card" data-testid="folder-share-site" data-site={site.id} data-state={state.kind}>
        <SettingsRow
          labelId={labelId}
          label={head}
          hint={ended ? undefined : t('fs.notShared')}
          detail={
            <>
              {ended && (
                <SettingsNote tone="warning" data-testid="folder-share-ended" data-status={ended.status}>
                  {ended.status === 'removed' ? (ended.reason ? t('fs.removed', { reason: ended.reason }) : t('fs.removedNoReason')) : ended.status === 'revoked' ? t('fs.revoked') : t('fs.gone')}
                </SettingsNote>
              )}
              {errorNote}
            </>
          }
        >
          <SettingsButton variant="primary" data-testid="folder-share-start" disabled={busy !== null} onClick={onShare}>
            {busy === 'share' && <span className="oa-spinner" aria-hidden="true" />}
            {busy === 'share' ? t('fs.sharing') : ended ? t('fs.again') : t('fs.button')}
          </SettingsButton>
        </SettingsRow>
      </div>
    );
  }
  if (state.kind === 'working') {
    return (
      <div className="oa-set-card" data-testid="folder-share-site" data-site={site.id} data-state="working">
        <SettingsRow labelId={labelId} label={head} detail={<Progress t={t} state={state} />} />
      </div>
    );
  }
  const { share } = state;
  const isLive = share.sync === 'live';
  // Keep the ordinary address and Stop available when a site's current invitations cannot be verified.
  const available = site.enabled && site.state === 'ready';
  const sharing = isLive && available && live?.manage === 'here' ? live.sharing : null;
  const invite = sharing ? viewerInvite(sharing.cloud.access, sharing.links) : null;
  const failures = failureLines(t, state.failed, nameOf);
  const behindWhat = behindText(t, state.behindBy);
  const sent = whenText(share.updated_at, lang, t, now);
  const waiting = state.behind || state.unsent > 0;
  return (
    <div className="oa-set-card oa-fs-site-on" data-testid="folder-share-site" data-site={site.id} data-state="on" data-sync={isLive ? 'live' : 'snapshot'} data-behind={String(state.behind)} data-unsent={state.unsent}>
      <SettingsRow
        labelId={labelId}
        label={head}
        hint={<span data-testid="folder-share-summary">{[isLive ? t('fs.live') : t('fs.snapshot'), sent && t('fs.updated', { time: sent })].filter(Boolean).join(' · ')}</span>}
        detail={
          <div className="oa-fs-link">
            <a href={share.url} target="_blank" rel="noopener noreferrer" className="oa-fs-url" data-testid="folder-share-url" title={share.url}>
              {share.url}
            </a>
          </div>
        }
      >
        {invite && (
          <SettingsButton variant="primary" data-testid="folder-share-viewer-invite" disabled={busy !== null} onClick={() => void copyUrl(invite)}>
            {t('fs.copyViewer')}
          </SettingsButton>
        )}
        <SettingsButton data-testid="folder-share-copy" onClick={() => void copyUrl(share.url)}>
          <Icon d={ICON.link} size={14} />
          {t(isLive ? 'fs.copyAddress' : 'fs.copy')}
        </SettingsButton>
        <a className="oa-set-btn" href={share.url} target="_blank" rel="noopener noreferrer" data-testid="folder-share-open">
          <Icon d={ICON.external} size={12} />
          {t('fs.open')}
        </a>
      </SettingsRow>
      <SettingsRow
        hint={state.behind ? [t('fs.behind'), behindWhat].filter(Boolean).join(' ') : t('fs.upToDate')}
        data-testid="folder-share-update-row"
        detail={
          <>
            {state.unsent > 0 && (
              <span className="oa-set-hint" data-testid="folder-share-unsent">
                {state.unsent === 1 ? t('fs.unsentOne') : t('fs.unsent', { count: String(state.unsent) })}
              </span>
            )}
            {state.failed &&
              (failures.some((line) => line.artifact) ? (
                <div data-testid="folder-share-failed">
                  <SettingsNote tone="danger">{t('fs.failures')}</SettingsNote>
                  <ul className="oa-fs-reasons">
                    {failures.map((line, i) => (
                      <li key={line.artifact || i} data-artifact={line.artifact}>
                        {line.title && <span className="oa-fs-reason-title">{line.title}</span>}
                        {line.title ? ' — ' : ''}
                        {line.why}
                      </li>
                    ))}
                  </ul>
                </div>
              ) : (
                <SettingsNote tone="danger" data-testid="folder-share-failed">
                  {t('fs.failedSome', { error: state.failed.error ?? '' })}
                </SettingsNote>
              ))}
            {errorNote}
          </>
        }
      >
        <SettingsButton variant={waiting ? 'primary' : 'default'} data-testid="folder-share-update" disabled={busy !== null || !waiting} onClick={onUpdate}>
          {busy === 'update' && <span className="oa-spinner" aria-hidden="true" />}
          {busy === 'update' ? t('fs.updating') : t('fs.update')}
        </SettingsButton>
      </SettingsRow>
      {isLive && <LiveSharing t={t} site={site} view={available ? live : undefined} busy={busy !== null} onChange={(sharing) => onSettings({ sharing })} />}
      <SettingsRow label={t('fs.auto')} labelId={`${labelId}-auto`} hint={t(isLive ? 'fs.liveAutoHint' : 'fs.autoHint')}>
        <SettingsSwitch checked={share.auto} disabled={busy !== null} aria-labelledby={`${labelId}-auto`} data-testid="folder-share-auto-switch" onChange={(on) => onSettings({ auto: on })} />
      </SettingsRow>
      {!isLive && site.caps.snapshot?.copy !== false && (
        <SettingsRow label={t('fs.copies')} labelId={`${labelId}-copies`} hint={t('fs.copiesHint')}>
          <SettingsSwitch checked={share.allow_copy} disabled={busy !== null} aria-labelledby={`${labelId}-copies`} data-testid="folder-share-copies-switch" onChange={(on) => onSettings({ allow_copy: on })} />
        </SettingsRow>
      )}
      {state.excluded.length > 0 && (
        <SettingsRow
          detail={
            <details className="oa-fs-excluded" data-testid="folder-share-excluded">
              <summary>{t('fs.excluded', { count: String(state.excluded.length) })}</summary>
              <ul className="oa-fs-reasons">
                {state.excluded.map((id) => (
                  <li key={id} data-item={id}>
                    <span className="oa-fs-reason-title">{nameOf(id)}</span>
                    <button type="button" className="oa-fs-link-btn" data-testid="folder-share-include" disabled={busy !== null} onClick={() => onInclude(id)}>
                      {t('fs.include')}
                    </button>
                  </li>
                ))}
              </ul>
            </details>
          }
        />
      )}
      <SettingsRow>
        <SettingsButton variant="danger" data-testid="folder-share-stop" disabled={busy !== null} onClick={onStop}>
          {busy === 'stop' && <span className="oa-spinner" aria-hidden="true" />}
          {t('fs.stop')}
        </SettingsButton>
      </SettingsRow>
    </div>
  );
}

/** The sharing of a folder of this computer's library, as a dialog over the page. */
export function FolderSharingDialog({ t, folder, onClose }: { t: Translate; folder: PageFolder; onClose(): void }) {
  const { call, settings } = useRoutes();
  const changes = usePage((s) => s.changes);
  const takeShareStatus = usePage((s) => s.takeShareStatus);
  const showToast = usePage((s) => s.showToast);
  const openSettings = usePage((s) => s.openSettings);
  const folders = usePage((s) => s.folders);
  const [sites, setSites] = useState<SitesView | null>(null);
  const [sitesError, setSitesError] = useState('');
  const [readFresh, setReadFresh] = useState(false);
  const [live, setLive] = useState<FolderShareStatus['live']>(undefined);
  const [busy, setBusy] = useState<Record<string, Busy>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [dialog, setDialog] = useState<{ kind: 'share' | 'stop'; site: SiteView } | null>(null);
  const mounted = useRef(true);
  useEffect(
    () => () => {
      mounted.current = false;
    },
    [],
  );
  const id = folder.id;
  const name = folderLabel(folder, t);

  const take = useCallback(
    (status: FolderShareStatus) => {
      takeShareStatus(status);
      if (mounted.current) setLive(status.live);
    },
    [takeShareStatus],
  );

  // What each site offers is the daemon's last reading of it: read again when the library changes, and each site read
  // afresh once (a site's folders show only once its discovery document has been read).
  const latest = useRef(0);
  const loadSites = useCallback(
    async (fresh: boolean) => {
      if (!settings) return;
      const run = ++latest.current;
      try {
        const out = await settings.call<SitesView>('sites', fresh ? { query: { fresh: '1' } } : undefined);
        if (run !== latest.current || !mounted.current) return;
        setSites(out);
        setSitesError('');
      } catch (failure) {
        if (run === latest.current && mounted.current) setSitesError(errorText(failure));
      } finally {
        if (fresh && mounted.current) setReadFresh(true);
      }
    },
    [settings],
  );
  useEffect(() => {
    void loadSites(false);
  }, [loadSites, changes]);
  useEffect(() => {
    void loadSites(true);
  }, [loadSites]);
  // Where each send stands and how a live folder is shared: once on opening, then from what each route answers and the
  // daemon's events.
  useEffect(() => {
    let alive = true;
    call<FolderShareStatus>('folders.share.status', { query: { id, fresh: '1' } }).then(
      (status) => alive && take(status),
      () => undefined,
    );
    return () => {
      alive = false;
    };
  }, [call, id, take]);

  /** Runs one sharing route for a site: the card says it is busy, its answer is the folder's, a failure stays on the card. */
  const run = async (site: string, what: Busy, route: 'folders.share' | 'folders.share.settings' | 'folders.share.stop' | 'folders.share.exclude', body: Record<string, unknown>) => {
    setBusy((now) => ({ ...now, [site]: what }));
    setErrors(({ [site]: _gone, ...rest }) => rest);
    try {
      const status = await call<FolderShareStatus>(route, { body: { id, site, ...body } });
      take(status);
      if (route === 'folders.share.stop') showToast(t('fs.stopped', { name, site: sites?.sites.find((s) => s.id === site)?.name ?? site }));
    } catch (failure) {
      if (mounted.current) {
        const words = route === 'folders.share' ? t('fs.failed', { error: errorText(failure) }) : t('fs.changeFailed', { error: errorText(failure) });
        setErrors((now) => ({ ...now, [site]: words }));
      }
    } finally {
      if (mounted.current) setBusy(({ [site]: _done, ...rest }) => rest);
    }
  };

  const title = t('fs.title', { name });
  const cards = sites ? folderSiteCards(sites, folder) : [];
  const above = (folder.sharedBy ?? []).filter((by) => by.id !== folder.id);
  const byId = new Map(folders.map((f) => [f.id, f]));
  const siteName = (site: string) => sites?.sites.find((s) => s.id === site)?.name ?? site;
  return (
    <Dialog label={title} onClose={onClose} wide testId="folder-share-dialog">
      <h2>{title}</h2>
      <p className="oa-fs-intro">{t('fs.intro')}</p>
      {above.length > 0 && (
        <div data-testid="folder-share-above">
          {above.map((by) => (
            <SettingsNote key={`${by.site} ${by.id}`} data-site={by.site} data-folder={by.id}>
              {t('fs.sharedBy', { site: siteName(by.site), folder: byId.get(by.id) ? folderLabel(byId.get(by.id)!, t) : by.name })}
            </SettingsNote>
          ))}
        </div>
      )}
      <div className="oa-fs-cards" data-testid="folder-sharing" data-state={!sites || (cards.length === 0 && !readFresh) ? 'loading' : 'ready'}>
        {!settings ? null : !sites ? (
          sitesError ? <SettingsNote tone="danger">{t('sharingCouldNotLoad', { error: sitesError })}</SettingsNote> : <Loading t={t} />
        ) : cards.length === 0 && !readFresh ? (
          <Loading t={t} />
        ) : cards.length === 0 ? (
          <p className="oa-set-hint" data-testid="folder-share-none">
            {t('fs.none')}{' '}
            <button
              type="button"
              className="oa-fs-link-btn"
              onClick={() => {
                onClose();
                openSettings('sharing');
              }}
            >
              {t('fs.settings')}
            </button>
          </p>
        ) : (
          cards.map((site) => (
            <SiteCard
              key={site.id}
              t={t}
              folder={folder}
              site={site}
              live={live?.[site.id]}
              busy={busy[site.id] ?? null}
              error={errors[site.id] ?? ''}
              onShare={() => setDialog({ kind: 'share', site })}
              onUpdate={() => void run(site.id, 'update', 'folders.share', { update: true })}
              onSettings={(change) => void run(site.id, 'settings', 'folders.share.settings', change)}
              onInclude={(item) => void run(site.id, 'settings', 'folders.share.exclude', { include: [item] })}
              onStop={() => setDialog({ kind: 'stop', site })}
            />
          ))
        )}
      </div>
      <div className="oa-dialog-actions">
        <button type="button" className="oa-btn" data-testid="folder-share-done" onClick={onClose}>
          {t('dialog.close')}
        </button>
      </div>
      {dialog?.kind === 'share' && (
        <ConfirmDialog
          t={t}
          folder={folder}
          site={dialog.site}
          onClose={() => setDialog(null)}
          onShare={(body) => {
            const site = dialog.site.id;
            setDialog(null);
            void run(site, 'share', 'folders.share', body);
          }}
        />
      )}
      {dialog?.kind === 'stop' && (
        <Dialog label={t('fs.stopTitle', { name, site: dialog.site.name })} onClose={() => setDialog(null)} testId="folder-share-stop-dialog">
          <h2>{t('fs.stopTitle', { name, site: dialog.site.name })}</h2>
          <p>{folder.shares?.[dialog.site.id]?.sync === 'live' ? t('fs.liveStopBody', { site: dialog.site.name }) : t('fs.stopBody')}</p>
          <div className="oa-dialog-actions">
            <button type="button" className="oa-btn" onClick={() => setDialog(null)}>
              {t('dialog.cancel')}
            </button>
            <button
              type="button"
              className="oa-btn"
              data-danger="true"
              data-testid="folder-share-stop-confirm"
              onClick={() => {
                const site = dialog.site.id;
                setDialog(null);
                void run(site, 'stop', 'folders.share.stop', {});
              }}
            >
              {t('fs.stopConfirm')}
            </button>
          </div>
        </Dialog>
      )}
    </Dialog>
  );
}
