/**
 * The Share tab's older sections, for a daemon from before sites (it answers 404 for `GET shares`): this network's
 * sharing, "Anyone with the link" (`webshare.*`) and "Publish to the web" (`remotes.*`), as the panel showed them then.
 * A type server's own Shell (no daemon) shows this network's sharing only, through its `sharePath`.
 */

import type { ShareView, WebShareAccountView, WebShareFacts, WebShareProgress, WebShareStatusView } from '@openartifactsai/protocol';
import { Check, ChevronDown, ChevronRight, Cloud, CloudOff, ExternalLink, Globe, LoaderCircle, Lock, TriangleAlert } from 'lucide-react';
import { useContext, useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { Button, IconButton, SelectInput, SwitchInput, TextInput, cn } from '@openartifactsai/ui';
import { ago } from '../../../lib/format.ts';
import { locale, t, type MessageKey } from '../../../lib/i18n.ts';
import {
  autoText,
  autoView,
  checkHostAddress,
  defaultSite,
  hostLabel,
  offersDefaultPicker,
  publishedOf,
  remoteState,
  suggestName,
  syncText,
  syncView,
  type RemoteArtifact,
  type RemoteInfo,
  type RemoteState,
} from '../../../lib/publish.ts';
import { networkStatus, shareLayout } from '../../../lib/share-layout.ts';
import { typeNameOf } from '../../../lib/usage.ts';
import { autoNote, endedText, factsLine, isRunning, leftOutLines, manageUrl, progressShare, progressText, refusalText, webShareStage } from '../../../lib/web-share.ts';
import {
  cancelWebShareSignIn,
  closeConnect,
  closeWebShareConfirm,
  connectSite,
  openConnect,
  openWebShareConfirm,
  publishTo,
  refreshShare,
  setAutoPublish,
  setDefaultSite,
  setWebShareSetting,
  shellLink,
  signInWebShare,
  signOutWebShare,
  startWebShare,
  stopWebShare,
  unpublish,
  updateWebShare,
} from '../../actions.ts';
import { openExternal } from '../../bridge.ts';
import { ROLES } from '../../model.ts';
import { useBoot, useShell } from '../../store.ts';
import { AccessBlock, NetworkAccess } from './blocks/Access.tsx';
import { PublishedData } from './blocks/Content.tsx';
import { LinkRow, LinksBlock } from './blocks/Links.tsx';
import { PeopleBlock, OwnerRow } from './blocks/People.tsx';
import { Circle, CopyButton, Label, LayersContext, PILL, ROW, openTab, said } from './parts.tsx';

// ---- publishing to the web ------------------------------------------------------------------------------------------

const REMOTE_STATE: Record<RemoteState, MessageKey> = {
  connected: 'pubStateConnected',
  connecting: 'pubStateConnecting',
  unreachable: 'pubStateUnreachable',
  signed_out: 'pubStateSignedOut',
};


/** The connect form: the site's address and a name for it (suggested from the address until typed over). */
function ConnectForm({ host, name, error, taken }: { host: string; name: string; error: string; taken: string[] }) {
  const [address, setAddress] = useState(host);
  const [label, setLabel] = useState(name);
  const [named, setNamed] = useState(!!name);
  const hostId = useId();
  const nameId = useId();
  const checked = checkHostAddress(address);
  const insecure = checked.ok && checked.insecure === true;
  const shownName = named ? label : address.trim() ? suggestName(checked.ok ? checked.host : `https://${address.trim()}`, taken) : '';
  return (
    <form
      data-publish-form=""
      className="mt-2 rounded-xl border border-line p-3"
      onSubmit={(event) => {
        event.preventDefault();
        void connectSite(address, shownName);
      }}
    >
      <label htmlFor={hostId} className="mb-1 block text-xs font-medium">
        {t('pubAddress')}
      </label>
      <TextInput
        id={hostId}
        autoFocus
        value={address}
        type="text"
        inputMode="url"
        autoComplete="url"
        spellCheck={false}
        placeholder={t('pubAddressPlaceholder')}
        className="h-8 w-full text-[13px]"
        onChange={(event) => setAddress(event.target.value)}
      />
      <div className="mt-1 text-xs text-fg-muted">{t('pubAddressHint')}</div>
      {insecure ? (
        <div data-publish-insecure="" className="mt-1 flex items-start gap-1.5 text-xs text-warning">
          <TriangleAlert className="mt-px size-3.5 shrink-0" />
          {t('pubInsecureWarning')}
        </div>
      ) : null}
      <label htmlFor={nameId} className="mb-1 mt-3 block text-xs font-medium">
        {t('pubName')}
      </label>
      <TextInput
        id={nameId}
        value={shownName}
        type="text"
        autoComplete="off"
        spellCheck={false}
        className="h-8 w-40 text-[13px]"
        onChange={(event) => {
          setNamed(true);
          setLabel(event.target.value);
        }}
      />
      <div className="mt-1 text-xs text-fg-muted">{t('pubNameHint')}</div>
      {error ? (
        <div role="alert" className="mt-2 text-xs text-danger">
          {error}
        </div>
      ) : null}
      <div className="mt-3 flex justify-end gap-2">
        <Button size="lg" onClick={() => closeConnect()}>
          {t('cancel')}
        </Button>
        <Button type="submit" size="lg" variant="primary" disabled={!address.trim()}>
          {t('pubConnect')}
        </Button>
      </div>
    </form>
  );
}

/** Where connecting a site stands: the form, the code to approve, success, or why it failed. */
function ConnectBox({ taken }: { taken: string[] }) {
  const connect = useShell((state) => state.publish.connect);
  switch (connect.step) {
    case 'closed':
      return null;
    case 'form':
      return <ConnectForm host={connect.host} name={connect.name} error={connect.error} taken={taken} />;
    case 'starting':
      return (
        <div className="mt-2 flex items-center gap-2 rounded-xl border border-line p-3 text-fg-muted">
          <LoaderCircle className="size-4 animate-spin" />
          {t('pubConnecting')}
        </div>
      );
    case 'code': {
      const { start } = connect;
      return (
        <div data-publish-code="" className="mt-2 rounded-xl border border-line p-3">
          <div className="font-medium">{t('pubCodeTitle', { host: hostLabel(start.host) })}</div>
          <p className="mb-2 mt-1 text-xs text-fg-muted">{t('pubCodeBody')}</p>
          <div className="mb-2.5 select-all rounded-lg bg-surface-2 py-2 text-center font-mono text-xl font-semibold tracking-[0.2em]">{start.user_code}</div>
          {start.opened ? <p className="mb-2 mt-0 text-xs text-fg-muted">{t('pubCodeOpened')}</p> : null}
          <div className="flex flex-wrap items-center gap-2">
            <Button size="lg" variant="primary" icon={<ExternalLink className="size-3.5" />} onClick={() => openTab(start.verification_uri_complete)}>
              {t('pubOpenApproval')}
            </Button>
            <span className="flex flex-1 items-center gap-1.5 text-xs text-fg-muted">
              <LoaderCircle className="size-3.5 animate-spin" />
              {t('pubWaitingApproval')}
            </span>
            <Button size="lg" variant="ghost" onClick={() => closeConnect()}>
              {t('cancel')}
            </Button>
          </div>
        </div>
      );
    }
    case 'done':
      return (
        <div role="status" className="mt-2 flex items-center gap-2 text-xs text-success">
          <Check className="size-3.5 shrink-0" />
          {t('pubConnected', { host: hostLabel(connect.host), name: connect.user })}
        </div>
      );
    case 'failed':
      return (
        <div className="mt-2 rounded-xl border border-line p-3">
          <div role="alert" className="text-xs text-danger">
            {connect.error}
          </div>
          <div className="mt-2.5 flex justify-end gap-2">
            <Button size="lg" variant="ghost" onClick={() => closeConnect()}>
              {t('cancel')}
            </Button>
            <Button size="lg" onClick={() => openConnect({ host: connect.host, name: connect.name })}>
              {t('pubTryAgain')}
            </Button>
          </div>
        </div>
      );
  }
}

/** A site this computer can publish to: its name, address, account and state, and Publish (or Connect again). */
function RemoteRow({ remote, isDefault }: { remote: RemoteInfo; isDefault: boolean }) {
  const busy = useShell((state) => state.publish.busy);
  const state = remoteState(remote);
  const publishing = busy === `publish:${remote.name}`;
  const sub = [remote.user ? t('pubSignedInAs', { name: remote.user.name || remote.user.email || remote.user.id }) : '', t(REMOTE_STATE[state])].filter(Boolean).join(' · ');
  if (remote.approval) return <ApprovalBox remote={remote} />;
  return (
    <div className={ROW} data-publish-remote={remote.name}>
      <Circle dim={state === 'signed_out'}>{state === 'unreachable' || state === 'signed_out' ? <CloudOff className="size-4" /> : <Cloud className="size-4" />}</Circle>
      <div className="min-w-0 flex-1">
        <div className="truncate">
          {remote.name} <span className="text-fg-muted">· {hostLabel(remote.host)}</span>
          {isDefault ? (
            <span data-publish-default="" className="ml-1.5 rounded bg-surface-2 px-1 text-[11px] text-fg-muted">
              {t('pubDefaultMark')}
            </span>
          ) : null}
        </div>
        <div className={cn('truncate text-xs', state === 'connected' ? 'text-success' : 'text-fg-muted')}>{sub}</div>
        {remote.insecure ? <div className="truncate text-xs text-warning">{t('pubInsecureWarning')}</div> : null}
      </div>
      {state === 'signed_out' ? (
        <Button size="lg" variant="soft" className={PILL} onClick={() => openConnect({ host: remote.host, name: remote.name })}>
          {t('pubReconnect')}
        </Button>
      ) : (
        <Button size="lg" variant="primary" disabled={!!busy} icon={publishing ? <LoaderCircle className="size-3.5 animate-spin" /> : undefined} onClick={() => void publishTo(remote.name)}>
          {publishing ? t('pubPublishing') : t('pubPublish')}
        </Button>
      )}
    </div>
  );
}

/** A preset site waiting for the person to approve this computer: its code and the approval page (no browser opened). */
function ApprovalBox({ remote }: { remote: RemoteInfo }) {
  const approval = remote.approval!;
  const host = hostLabel(remote.host);
  return (
    <div data-publish-approval={remote.name} className="mt-2 rounded-xl border border-line p-3">
      <div className="font-medium">{t('pubApprovalTitle', { host })}</div>
      <p className="mb-2 mt-1 text-xs text-fg-muted">{t('pubApprovalBody', { host })}</p>
      <div className="mb-2.5 select-all rounded-lg bg-surface-2 py-2 text-center font-mono text-xl font-semibold tracking-[0.2em]">{approval.user_code}</div>
      {remote.insecure ? <p className="mb-2 mt-0 text-xs text-warning">{t('pubInsecureWarning')}</p> : null}
      <div className="flex flex-wrap items-center gap-2">
        <Button size="lg" variant="primary" icon={<ExternalLink className="size-3.5" />} onClick={() => openTab(approval.verification_uri_complete)}>
          {t('pubOpenApproval')}
        </Button>
        <span className="flex flex-1 items-center gap-1.5 text-xs text-fg-muted">
          <LoaderCircle className="size-3.5 animate-spin" />
          {t('pubWaitingApproval')}
        </span>
      </div>
    </div>
  );
}

/** Publishing by itself: the switch, and the default site when more than one is connected. A person's choice only. */
function AutoPublishSettings({ remotes }: { remotes: RemoteInfo[] }) {
  const cloud = useShell((state) => state.publish.cloud);
  const busy = useShell((state) => state.publish.busy);
  if (!cloud) return null;
  const site = defaultSite(remotes, cloud);
  const siteHost = remotes.find((r) => r.name === site)?.host;
  const on = cloud.publish === 'auto';
  return (
    <div data-publish-auto={on ? 'on' : 'off'} className="mt-2 border-t border-line pt-2">
      {offersDefaultPicker(remotes) ? (
        <label className="flex min-h-9 items-center gap-3 py-1">
          <span className="min-w-0 flex-1">{t('pubDefaultSite')}</span>
          <SelectInput
            aria-label={t('pubDefaultSite')}
            value={site}
            className="h-8 max-w-60 overflow-hidden whitespace-nowrap text-[13px]"
            options={remotes.map((r) => ({ value: r.name, label: `${r.name} · ${hostLabel(r.host)}` }))}
            onChange={(name) => void setDefaultSite(name)}
          />
        </label>
      ) : null}
      <label className="flex min-h-9 cursor-default items-center gap-3 py-1">
        <span className="min-w-0 flex-1">{t('pubAutoSwitch')}</span>
        <SwitchInput checked={on} disabled={!!busy || (!on && !site)} aria-label={t('pubAutoSwitch')} onChange={(next) => void setAutoPublish(next)} />
      </label>
      <div className="text-xs text-fg-muted">{site && siteHost ? (on ? t('pubAutoHint', { host: hostLabel(siteHost) }) : null) : t('pubAutoNoSite')}</div>
    </div>
  );
}

const SYNC_TONE: Record<ReturnType<typeof syncView>['kind'], string> = {
  in_sync: 'text-success',
  waiting: 'text-fg-muted',
  offline: 'text-warning',
  signed_out: 'text-warning',
  failed: 'text-danger',
};

/** A published artifact: its web address (Copy, Open), how its sync stands, where sharing is managed, Unpublish. */
function Published({ remote, artifact }: { remote: RemoteInfo; artifact: RemoteArtifact }) {
  const layers = useContext(LayersContext);
  const busy = useShell((state) => state.publish.busy);
  const sync = syncView(remote, artifact);
  const text = syncText(sync, remote.host, ago);
  const host = hostLabel(remote.host);
  return (
    <div data-publish-state={sync.kind}>
      <div className={ROW} title={artifact.view_url}>
        <Circle>
          <Globe className="size-4" />
        </Circle>
        <div className="min-w-0 flex-1">
          <div className="truncate">{t('pubPublishedAt', { host })}</div>
          <div className="truncate text-xs text-fg-muted">{artifact.view_url}</div>
        </div>
        <CopyButton which="web" url={artifact.view_url} label={t('copyArtifactAddress')} />
        <IconButton label={t('pubOpen')} size="lg" icon={<ExternalLink className="size-4" />} onClick={() => openTab(artifact.view_url)} />
      </div>
      <div className={cn('mt-0.5 flex items-start gap-1.5 text-xs', SYNC_TONE[sync.kind])} role="status" data-publish-sync="">
        {sync.kind === 'in_sync' ? <Check className="mt-px size-3.5 shrink-0" /> : sync.kind === 'waiting' ? <LoaderCircle className="mt-px size-3.5 shrink-0" /> : <CloudOff className="mt-px size-3.5 shrink-0" />}
        <span className="min-w-0 flex-1 break-words">
          {t(text.key, text.vars)}
          {(sync.kind === 'offline' || sync.kind === 'failed') && sync.count ? ` · ${t(sync.count === 1 ? 'pubWaitingOne' : 'pubWaiting', { count: sync.count })}` : ''}
        </span>
        {sync.kind === 'signed_out' ? (
          <button type="button" className="shrink-0 text-accent hover:underline" onClick={() => openConnect({ host: remote.host, name: remote.name })}>
            {t('pubReconnect')}
          </button>
        ) : null}
      </div>
      <p className="mb-0 mt-2.5 text-xs text-fg-muted">
        {t('pubManage')}{' '}
        <a
          href={artifact.view_url}
          target="_blank"
          rel="noopener"
          className="text-accent hover:underline"
          onClick={(event) => {
            event.preventDefault();
            openExternal(artifact.view_url);
          }}
        >
          {t('pubManageLink')}
        </a>
      </p>
      <p className="mb-0 mt-1 text-xs text-fg-muted">{t('pubOpensThere')}</p>
      <PublishedData host={host} />
      <div className="mt-2.5 flex justify-end">
        <Button
          size="lg"
          variant="ghost"
          tone="danger"
          disabled={!!busy}
          icon={busy === 'unpublish' ? <LoaderCircle className="size-3.5 animate-spin" /> : undefined}
          onClick={() =>
            layers.ask({
              title: t('unpubTitle'),
              body: t('unpubBody', { host }),
              ok: t('pubUnpublish'),
              run: () => void unpublish(),
            })
          }
        >
          {busy === 'unpublish' ? t('pubUnpublishing') : t('pubUnpublish')}
        </Button>
      </div>
    </div>
  );
}

/** "Publish to the web" in the local Share tab: connect a site, publish there, or the published state. */
function PublishSection() {
  const id = useShell((state) => state.boot?.id ?? '');
  const remotes = useShell((state) => state.publish.remotes);
  const missing = useShell((state) => state.publish.missing);
  const step = useShell((state) => state.publish.connect.step);
  const error = useShell((state) => state.publish.error);
  const cloud = useShell((state) => state.publish.cloud);
  const data = useShell((state) => state.publish.data);
  if (missing || remotes === null) return null;
  const published = publishedOf(remotes, id);
  const taken = remotes.map((r) => r.name);
  const auto = published ? null : autoView(cloud, id);
  const autoSaid = auto ? autoText(auto, remotes) : null;
  const site = defaultSite(remotes, cloud);
  return (
    <section data-share-publish="">
      <Label>{t('pubTitle')}</Label>
      {auto && autoSaid ? (
        <div data-publish-auto-state={auto.kind} role="status" className={cn('mb-1 flex items-start gap-1.5 text-xs', auto.kind === 'failed' ? 'text-warning' : 'text-fg-muted')}>
          {auto.kind === 'failed' ? <CloudOff className="mt-px size-3.5 shrink-0" /> : <LoaderCircle className="mt-px size-3.5 shrink-0 animate-spin" />}
          <span className="min-w-0 flex-1 break-words">{t(autoSaid.key, autoSaid.vars)}</span>
        </div>
      ) : null}
      {published ? (
        <Published remote={published.remote} artifact={published.artifact} />
      ) : remotes.length ? (
        <>
          {remotes.map((remote) => (
            <RemoteRow key={remote.name} remote={remote} isDefault={offersDefaultPicker(remotes) && remote.name === site} />
          ))}
          {data?.live ? (
            <p data-publish-data-note="" className="mb-0 mt-1 text-xs text-fg-muted">
              {t('pubDataNote')}
            </p>
          ) : null}
          {step === 'closed' || step === 'done' ? (
            <button type="button" className="mt-1 text-xs text-accent hover:underline" onClick={() => openConnect()}>
              {t('pubConnectAnother')}
            </button>
          ) : null}
        </>
      ) : (
        <div className={ROW}>
          <Circle>
            <Globe className="size-4" />
          </Circle>
          <div className="min-w-0 flex-1 text-xs text-fg-muted">{t('pubIntro')}</div>
          {step === 'closed' ? (
            <Button size="lg" variant="soft" className={PILL} onClick={() => openConnect()}>
              {t('pubConnectSite')}
            </Button>
          ) : null}
        </div>
      )}
      {published && step === 'done' ? null : <ConnectBox taken={taken} />}
      {remotes.length ? <AutoPublishSettings remotes={remotes} /> : null}
      {error ? (
        <div role="alert" className="mt-2 text-xs text-danger">
          {error}
        </div>
      ) : null}
    </section>
  );
}

// ---- "Anyone with the link" ------------------------------------------------------------------------------------

// ---- "Anyone with the link": sharing to the web through the share service -------------------------------------------

/** Signing this computer in to the share service: the button, the code to check, or why it failed. */
function WebSignIn({ host }: { host: string }) {
  const signIn = useShell((state) => state.webShare.signIn);
  switch (signIn.step) {
    case 'idle':
      return (
        <div className={ROW}>
          <Circle>
            <Globe className="size-4" />
          </Circle>
          <div className="min-w-0 flex-1 text-xs text-fg-muted">
            {t('wsIntro')} {t('wsSignInHint', { host })}
          </div>
          <Button size="lg" variant="soft" className={PILL} data-webshare-signin="" onClick={() => void signInWebShare()}>
            {t('wsSignIn')}
          </Button>
        </div>
      );
    case 'starting':
      return (
        <div role="status" className="mt-2 flex items-center gap-2 rounded-xl border border-line p-3 text-fg-muted">
          <LoaderCircle className="size-4 animate-spin" />
          {t('wsSigningIn')}
        </div>
      );
    case 'code': {
      const { start } = signIn;
      return (
        <div data-webshare-code="" className="mt-2 rounded-xl border border-line p-3">
          <div className="font-medium">{t('wsCodeTitle', { host: hostLabel(start.endpoint) })}</div>
          <p className="mb-2 mt-1 text-xs text-fg-muted">{t('wsCodeBody')}</p>
          <div aria-label={start.user_code.split('').join(' ')} className="mb-2.5 select-all rounded-lg bg-surface-2 py-2 text-center font-mono text-xl font-semibold tracking-[0.2em]">
            {start.user_code}
          </div>
          <p className="mb-2 mt-0 text-xs text-fg-muted">{t('wsCodeOpened')}</p>
          <div className="flex flex-wrap items-center gap-2">
            <Button size="lg" variant="primary" icon={<ExternalLink className="size-3.5" />} onClick={() => openTab(start.verification_uri_complete)}>
              {t('wsOpenSignIn')}
            </Button>
            <span role="status" className="flex flex-1 items-center gap-1.5 text-xs text-fg-muted">
              <LoaderCircle className="size-3.5 animate-spin" />
              {t('wsWaiting')}
            </span>
            <Button size="lg" variant="ghost" onClick={() => cancelWebShareSignIn()}>
              {t('cancel')}
            </Button>
          </div>
        </div>
      );
    }
    case 'failed':
      return (
        <div data-webshare-signin-failed="" className="mt-2 rounded-xl border border-line p-3">
          <div role="alert" className="text-xs text-danger">
            {signIn.error}
          </div>
          <div className="mt-2.5 flex justify-end gap-2">
            <Button size="lg" variant="ghost" onClick={() => cancelWebShareSignIn()}>
              {t('cancel')}
            </Button>
            <Button size="lg" onClick={() => void signInWebShare()}>
              {t('wsTryAgain')}
            </Button>
          </div>
        </div>
      );
  }
}

/** The confirmation before a first share: what goes and what stays here, who can see it, the copy choice, the terms. */
function WebShareConfirmBox({ facts }: { facts: WebShareFacts }) {
  const [allowCopy, setAllowCopy] = useState(true);
  const headingId = useId();
  const share = useRef<HTMLButtonElement>(null);
  const left = leftOutLines(facts.left_out);
  const counted = factsLine(facts);
  useEffect(() => {
    const frame = requestAnimationFrame(() => share.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, []);
  return (
    <form
      data-webshare-confirm=""
      role="group"
      aria-labelledby={headingId}
      className="mt-2 rounded-xl border border-line p-3"
      onSubmit={(event) => {
        event.preventDefault();
        if (facts.can_share) void startWebShare(allowCopy);
      }}
    >
      <div id={headingId} className="font-medium">
        {t('wsConfirmTitle', { title: facts.title })}
      </div>
      <div data-webshare-facts="" className="mt-1 text-xs text-fg-muted">
        {t(counted.key, counted.vars)} · {hostLabel(facts.endpoint)}
      </div>
      {left.length ? (
        <div data-webshare-left-out="" className="mt-2 text-xs text-fg-muted">
          {t('wsLeftOut')}
          <ul className="m-0 mt-0.5 list-disc pl-4">
            {left.map((line) => (
              <li key={line.key}>{t(line.key, line.vars)}</li>
            ))}
          </ul>
        </div>
      ) : null}
      <p className="mb-0 mt-2 text-xs">{t('wsAnyoneCanView')}</p>
      {facts.can_share ? (
        <>
          <label className="mt-2 flex items-start gap-2 text-xs">
            <input type="checkbox" data-webshare-allow-copy="" className="mt-0.5" checked={allowCopy} onChange={(event) => setAllowCopy(event.target.checked)} />
            <span>
              <span className="font-medium">{t('wsAllowCopy')}</span>
              <span className="block text-fg-muted">{t('wsAllowCopyHint')}</span>
            </span>
          </label>
          <p className="mb-0 mt-2 text-xs text-fg-muted">
            {t('wsAgree')}{' '}
            {facts.terms_url ? (
              <a href={facts.terms_url} target="_blank" rel="noopener" className="text-accent hover:underline" onClick={(event) => (event.preventDefault(), openTab(facts.terms_url))}>
                {t('wsTermsLink')}
              </a>
            ) : null}
            {facts.terms_url && facts.privacy_url ? ' · ' : null}
            {facts.privacy_url ? (
              <a href={facts.privacy_url} target="_blank" rel="noopener" className="text-accent hover:underline" onClick={(event) => (event.preventDefault(), openTab(facts.privacy_url))}>
                {t('wsPrivacyLink')}
              </a>
            ) : null}
          </p>
        </>
      ) : (
        <div role="alert" data-webshare-refusal={facts.refusal?.code ?? ''} className="mt-2 text-xs text-danger">
          {t('wsCannotShare', { reason: facts.refusal ? refusalText(facts.refusal, said) : t('wsFailed', { error: '' }) })}
        </div>
      )}
      <div className="mt-3 flex justify-end gap-2">
        <Button ref={facts.can_share ? undefined : share} size="lg" onClick={() => closeWebShareConfirm()}>
          {t('cancel')}
        </Button>
        {facts.can_share ? (
          <Button ref={share} type="submit" size="lg" variant="primary" data-webshare-share="">
            {t('wsShare')}
          </Button>
        ) : null}
      </div>
    </form>
  );
}

/** An upload under way: how far, as a bar and a sentence. */
function WebShareProgressRow({ progress }: { progress: WebShareProgress }) {
  const text = progressText(progress);
  const value = Math.round(progressShare(progress) * 100);
  return (
    <div data-webshare-progress={progress.phase} className="mt-1">
      <div role="progressbar" aria-label={t(text.key, text.vars)} aria-valuemin={0} aria-valuemax={100} aria-valuenow={value} className="h-1.5 overflow-hidden rounded-full bg-surface-2">
        <div className="h-full rounded-full bg-accent transition-[width] duration-200" style={{ width: `${value}%` }} />
      </div>
      <div role="status" className="mt-1 flex items-center gap-1.5 text-xs text-fg-muted">
        <LoaderCircle className="size-3.5 shrink-0 animate-spin" />
        {t(text.key, text.vars)}
      </div>
    </div>
  );
}

/** One on/off setting of a share, off while a change runs. */
function WebShareSwitch({ label, hint, checked, disabled, onChange, which }: { label: string; hint?: string; checked: boolean; disabled: boolean; onChange: (on: boolean) => void; which: string }) {
  return (
    <div data-webshare-setting={which} data-on={checked ? 'true' : 'false'}>
      <label className="flex min-h-9 cursor-default items-center gap-3 py-1">
        <span className="min-w-0 flex-1">{label}</span>
        <SwitchInput checked={checked} disabled={disabled} aria-label={label} onChange={onChange} />
      </label>
      {hint ? <div className="-mt-1 mb-1 text-xs text-fg-muted">{hint}</div> : null}
    </div>
  );
}

/** A shared artifact: its link (Copy, Open), when it was updated, "behind" with Update now, the switches, Stop. */
function WebShared({ status, enabled, signedIn }: { status: WebShareStatusView; enabled: boolean; signedIn: boolean }) {
  const layers = useContext(LayersContext);
  const busy = useShell((state) => state.webShare.busy);
  const share = status.share!;
  const updating = busy === 'update' || (isRunning(status.progress) && status.progress.kind === 'update');
  const note = autoNote(status.auto, (iso) => new Date(iso).toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' }));
  return (
    <div data-webshare-shared="">
      <div className={ROW} title={share.url}>
        <Circle>
          <Globe className="size-4" />
        </Circle>
        <div className="min-w-0 flex-1">
          <div data-webshare-url="" className="truncate">
            {share.url}
          </div>
          <div data-webshare-updated="" className="truncate text-xs text-fg-muted">
            {t('wsUpdatedAgo', { when: ago(share.updated_at) })}
          </div>
        </div>
        <CopyButton which="webshare" url={share.url} />
        <IconButton label={t('pubOpen')} size="lg" icon={<ExternalLink className="size-4" />} onClick={() => openTab(share.url)} />
      </div>
      {!enabled ? (
        <p role="status" className="mb-0 mt-1 text-xs text-warning">
          {t('wsOffShared')}
        </p>
      ) : isRunning(status.progress) && status.progress.kind === 'update' ? (
        <WebShareProgressRow progress={status.progress} />
      ) : status.behind ? (
        <div data-webshare-behind="" role="status" className="mt-1 flex items-center gap-2 text-xs text-fg-muted">
          <span className="min-w-0 flex-1">{t('wsBehind')}</span>
          <Button
            size="sm"
            variant="soft"
            className={PILL}
            disabled={!!busy || !signedIn}
            data-webshare-update=""
            icon={updating ? <LoaderCircle className="size-3.5 animate-spin" /> : undefined}
            onClick={() => void updateWebShare()}
          >
            {updating ? t('wsUpdating') : t('wsUpdateNow')}
          </Button>
        </div>
      ) : null}
      {note && enabled ? (
        <p data-webshare-auto-note={status.auto.code ?? ''} className="mb-0 mt-1 text-xs text-warning">
          {t(note.key, note.vars)}
        </p>
      ) : null}
      {enabled ? (
        <div className="mt-1">
          <WebShareSwitch which="auto" label={t('wsAuto')} hint={share.auto ? t('wsAutoHint') : undefined} checked={share.auto} disabled={!!busy || !signedIn} onChange={(on) => void setWebShareSetting({ auto: on })} />
          <WebShareSwitch which="allow-copy" label={t('wsAllowCopies')} checked={share.allow_copy} disabled={!!busy || !signedIn} onChange={(on) => void setWebShareSetting({ allow_copy: on })} />
        </div>
      ) : null}
      <div className="mt-2 flex justify-end">
        <Button
          size="lg"
          variant="ghost"
          tone="danger"
          disabled={!!busy}
          data-webshare-stop=""
          icon={busy === 'stop' ? <LoaderCircle className="size-3.5 animate-spin" /> : undefined}
          onClick={() =>
            layers.ask({
              title: t('wsStopTitle'),
              body: t('wsStopBody'),
              ok: t('wsStop'),
              run: () => void stopWebShare(),
            })
          }
        >
          {busy === 'stop' ? t('wsStopping') : t('wsStop')}
        </Button>
      </div>
    </div>
  );
}

/** Who this computer is signed in as, Sign out, and the service's own page for every share. */
function WebShareAccountRow({ account }: { account: WebShareAccountView }) {
  const busy = useShell((state) => state.webShare.busy);
  const manage = manageUrl(account.endpoint);
  return (
    <div data-webshare-account="" className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-line pt-2 text-xs text-fg-muted">
      <span className="min-w-0 flex-1 truncate">{t('wsAccount', { host: hostLabel(account.endpoint), name: account.user?.name || account.user?.id || '' })}</span>
      <a
        href={manage}
        target="_blank"
        rel="noopener"
        data-webshare-manage=""
        className="text-accent hover:underline"
        onClick={(event) => {
          event.preventDefault();
          openTab(manage);
        }}
      >
        {t('wsManageAll')}
      </a>
      <button type="button" data-webshare-signout="" disabled={!!busy} className="text-accent hover:underline disabled:opacity-45" onClick={() => void signOutWebShare()}>
        {t('wsSignOut')}
      </button>
    </div>
  );
}

/**
 * "Anyone with the link" in the local Share tab: sharing a read-only copy to the web through the share service. Signed
 * out: what it does, and Sign in. Signed in: Share…, which asks first. Uploading: how far. Shared: the link and its
 * settings, and Stop. With sharing turned off on this computer it shows only a link shared before (and Stop).
 */
function WebShareSection() {
  const account = useShell((state) => state.webShare.account);
  const status = useShell((state) => state.webShare.status);
  const confirm = useShell((state) => state.webShare.confirm);
  const error = useShell((state) => state.webShare.error);
  const signInStep = useShell((state) => state.webShare.signIn.step);
  const stage = webShareStage(account, status);
  if (stage === 'loading' || stage === 'off' || !account || !status) return null;
  const host = hostLabel(account.endpoint);
  const ended = !status.share && status.ended ? endedText(status.ended) : null;
  return (
    <section data-webshare={stage} aria-label={t('wsTitle')}>
      <Label>{t('wsTitle')}</Label>
      {ended ? (
        <div role="status" data-webshare-ended={status.ended?.status} className="mb-1 flex items-start gap-1.5 text-xs text-warning">
          <TriangleAlert className="mt-px size-3.5 shrink-0" />
          <span className="min-w-0 flex-1 break-words">
            {t(ended.key, ended.vars)} {t(status.ended?.status === 'removed' ? 'wsShareAgainRemoved' : 'wsShareAgain')}
          </span>
        </div>
      ) : null}
      {stage === 'shared' ? (
        <>
          <WebShared status={status} enabled={account.enabled} signedIn={account.signedIn} />
          {!account.signedIn && account.enabled ? <WebSignIn host={host} /> : null}
        </>
      ) : stage === 'uploading' ? (
        <WebShareProgressRow progress={status.progress!} />
      ) : stage === 'signed_out' ? (
        <WebSignIn host={host} />
      ) : confirm.step === 'open' ? (
        <WebShareConfirmBox facts={confirm.facts} />
      ) : (
        <div className={ROW}>
          <Circle>
            <Globe className="size-4" />
          </Circle>
          <div className="min-w-0 flex-1 text-xs text-fg-muted">{t('wsIntro')}</div>
          <Button
            size="lg"
            variant="soft"
            className={PILL}
            data-webshare-start=""
            disabled={confirm.step === 'loading'}
            icon={confirm.step === 'loading' ? <LoaderCircle className="size-3.5 animate-spin" /> : undefined}
            onClick={() => void openWebShareConfirm()}
          >
            {confirm.step === 'loading' ? t('wsChecking') : t('wsShareButton')}
          </Button>
        </div>
      )}
      {account.signedIn && signInStep === 'idle' ? <WebShareAccountRow account={account} /> : null}
      {error ? (
        <div role="alert" data-webshare-error="" className="mt-2 text-xs text-danger">
          {error}
        </div>
      ) : null}
    </section>
  );
}

/**
 * Sharing on this computer's network, under "Share on this network instead" for a published artifact: closed at first,
 * with a line saying its links open this computer's copy (and that it is on, while it is).
 */
function NetworkDisclosure({ view, children }: { view: ShareView | null; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const status = networkStatus(view);
  return (
    <section data-share-network={open ? 'open' : 'closed'} className="mt-4 border-t border-line pt-2">
      <button
        type="button"
        aria-expanded={open}
        className="-mx-2 flex w-[calc(100%+16px)] items-start gap-2 rounded-lg px-2 py-1.5 text-left outline-none hover:bg-surface-2 focus-visible:outline-2 focus-visible:outline-accent"
        onClick={() => setOpen(!open)}
      >
        {open ? <ChevronDown className="mt-0.5 size-4 shrink-0 text-fg-muted" /> : <ChevronRight className="mt-0.5 size-4 shrink-0 text-fg-muted" />}
        <span className="min-w-0 flex-1">
          <span className="block">
            {t('shareOnNetwork')}
            {status ? <span className="text-xs text-success"> · {t(status)}</span> : null}
          </span>
          <span className="block text-xs text-fg-muted">{t('shareOnNetworkSub')}</span>
        </span>
      </button>
      {open ? children : null}
    </section>
  );
}

/** Sharing on this computer's network: the owner, who joined, general access and the role links (or why it cannot). */
export function LanSharing({ view, unsupported }: { view: ShareView | null; unsupported: boolean }) {
  const boot = useBoot();
  if (!view) {
    return (
      <>
        <Label>{t('peopleWithAccess')}</Label>
        <OwnerRow />
        {unsupported ? (
          <AccessBlock>
            <div className={ROW}>
              <Circle>
                <Lock className="size-4" />
              </Circle>
              <div className="min-w-0 flex-1">
                <div>{t('onlyThisComputer')}</div>
                <div className="text-xs text-fg-muted">{t('cannotShare', { type: typeNameOf(boot.typeTitle, boot.type) })}</div>
              </div>
              <CopyButton which="page" url={shellLink()} />
            </div>
          </AccessBlock>
        ) : (
          <div className="py-2 text-xs text-fg-muted">{t('loading')}</div>
        )}
      </>
    );
  }
  const change = (request: Parameters<typeof refreshShare>[0]): Promise<boolean> => refreshShare(request);
  return (
    <>
      <PeopleBlock view={view} change={change} />
      <AccessBlock>
        <NetworkAccess view={view} change={change} />
      </AccessBlock>
      <LinksBlock>
        {ROLES.map((role) => (
          <LinkRow key={role} role={role} view={view} change={change} />
        ))}
      </LinksBlock>
      {view.lan ? (
        <p data-share-security="" className="mb-0 mt-1.5 text-xs text-fg-muted">
          {t('plainHttp')}
        </p>
      ) : null}
    </>
  );
}

/** The Share tab of a daemon from before sites: its three sections, as it showed them. */
export function OlderShareTab() {
  const boot = useBoot();
  const { view, unsupported } = useShell((state) => state.share);
  const remotes = useShell((state) => state.publish.remotes);
  const publishedUrl = useShell((state) => state.artifact?.remote?.url ?? null);
  // Published: the web page leads; this network's sharing waits under a disclosure. Otherwise as it always was.
  if (shareLayout({ id: boot.id, remotes, publishedUrl }) === 'published') {
    return (
      <>
        {remotes === null ? <div className="py-3 text-xs text-fg-muted">{t('loading')}</div> : <PublishSection />}
        <WebShareSection />
        <NetworkDisclosure view={view}>
          <LanSharing view={view} unsupported={unsupported} />
        </NetworkDisclosure>
      </>
    );
  }
  return (
    <>
      <LanSharing view={view} unsupported={unsupported} />
      <WebShareSection />
      <PublishSection />
    </>
  );
}
