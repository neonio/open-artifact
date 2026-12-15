/**
 * A card's content block: what people get and how it keeps up.
 *
 * - A snapshot: when it was updated, Update now, an upload's progress, Update automatically, Allow copies, why the
 *   last upload failed.
 * - Live: its address on the site, the earlier snapshot link that leads to it, how the sync stands and the changes
 *   waiting, Sync now, and a dashboard's data.
 * - Either, in library folders shared on the site: the first of them ("In the folder X", and how many more), and for a
 *   snapshot the switch between a link of its own and being reached only through its folders.
 */

import type { ShareSiteView, WebShareProgress } from '@openartifactsai/protocol';
import { Check, CloudOff, ExternalLink, Folder, Globe, LoaderCircle } from 'lucide-react';
import { useContext } from 'react';
import { Button, IconButton, cn } from '@openartifactsai/ui';
import { ago } from '../../../../lib/format.ts';
import { locale, t } from '../../../../lib/i18n.ts';
import { hostLabel, syncText, type SyncView } from '../../../../lib/publish.ts';
import { folderLine, liveSync, ownLink } from '../../../../lib/share-targets.ts';
import { offersSwitch } from '../../../model.ts';
import { autoNote, isRunning, progressShare, progressText } from '../../../../lib/web-share.ts';
import { refreshDataHere, setDataPublish } from '../../../actions.ts';
import { copySiteLink, setOwnLink, setShareSetting, signInSite, updateShare } from '../../../share-actions.ts';
import { useShell } from '../../../store.ts';
import { Circle, CopyButton, Label, LayersContext, PILL, ROW, SettingSwitch, openTab } from '../parts.tsx';

/** An upload under way: how far, as a bar and a sentence. */
export function ProgressRow({ progress }: { progress: WebShareProgress }) {
  const text = progressText(progress);
  const value = Math.round(progressShare(progress) * 100);
  return (
    <div data-share-progress={progress.phase} className="mt-1">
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

/** The link people open, with Copy and Open. */
function UrlRow({ url, which, address }: { url: string; which: string; address?: boolean }) {
  return (
    <div className={ROW} title={url}>
      <Circle>
        <Globe className="size-4" />
      </Circle>
      <div className="min-w-0 flex-1">
        <div data-share-url="" className="truncate">
          {url}
        </div>
      </div>
      <CopyButton which={which} url={url} label={t(address ? 'copyArtifactAddress' : 'copyLink')} onCopy={() => void copySiteLink(which, url)} />
      <IconButton label={t('pubOpen')} size="lg" icon={<ExternalLink className="size-4" />} onClick={() => openTab(url)} />
    </div>
  );
}

/**
 * The library folders shared on the card's site that take the artifact: "In the folder X" (and how many more), which
 * opens that folder on the home page where this Shell may leave the artifact (a host with its own way between artifacts
 * keeps it as words), and, for a snapshot, the switch between a link of its own and being reached only through them.
 */
function FoldersOf({ card, enabled }: { card: ShareSiteView; enabled: boolean }) {
  const busy = useShell((state) => state.sharing.busy);
  const navigate = useShell((state) => offersSwitch(state.host));
  const target = card.target!;
  const line = folderLine(target);
  const own = ownLink(target);
  if (!line) return null;
  const href = `/#folder/${encodeURIComponent(line.id)}`;
  const label = t('folderIn', { name: line.name });
  return (
    <div data-share-folders={card.site.id} className="mt-1">
      <div className="flex min-h-8 items-center gap-1.5 text-xs text-fg-muted">
        <Folder className="size-3.5 shrink-0" />
        <span className="min-w-0 flex-1 truncate">
          {navigate ? (
            <a
              href={href}
              data-share-folder={line.id}
              className="text-accent hover:underline"
              onClick={(event) => {
                event.preventDefault();
                location.href = href;
              }}
            >
              {label}
            </a>
          ) : (
            <span data-share-folder={line.id}>{label}</span>
          )}
          {line.more ? <span data-share-folder-more={line.more}>{t('folderMore', { count: String(line.more) })}</span> : null}
        </span>
      </div>
      {own !== null && enabled ? (
        <SettingSwitch
          which="own-link"
          label={t('ownLinkLabel')}
          hint={t(own ? 'ownLinkOn' : 'ownLinkOff')}
          checked={own}
          disabled={!!busy || !card.site.signedIn.includes('snapshot')}
          onChange={(on) => void setOwnLink(card.site.id, on)}
        />
      ) : null}
    </div>
  );
}

/** A snapshot on a site: its revision and its switches. `enabled`: sharing to the web is on here. */
export function SnapshotContent({ card, enabled }: { card: ShareSiteView; enabled: boolean }) {
  const busy = useShell((state) => state.sharing.busy);
  const target = card.target!;
  const status = card.snapshot ?? null;
  const site = card.site.id;
  const signedIn = card.site.signedIn.includes('snapshot');
  const progress = status?.progress && isRunning(status.progress) ? status.progress : null;
  const updating = busy === `${site}:update` || progress?.kind === 'update';
  const note = status ? autoNote(status.auto, (iso) => new Date(iso).toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' })) : null;
  const auto = target.auto ?? false;
  const allowCopy = target.allow_copy ?? false;
  return (
    <section data-share-block="content" data-share-content="snapshot">
      <Label>{t('contentLabel')}</Label>
      {target.url ? <UrlRow url={target.url} which={`${site}:url`} /> : null}
      <FoldersOf card={card} enabled={enabled} />
      {target.updated_at ? (
        <div className="flex min-h-9 items-center gap-2">
          <span data-share-updated="" className="min-w-0 flex-1 truncate text-fg-muted">
            {t('wsUpdatedAgo', { when: ago(target.updated_at) })}
            {target.behind ? <span data-share-behind=""> · {t('wsBehind')}</span> : null}
          </span>
          {enabled ? (
            <Button
              size="sm"
              variant="soft"
              className={PILL}
              disabled={!!busy || !signedIn || !!progress}
              data-share-update=""
              icon={updating ? <LoaderCircle className="size-3.5 animate-spin" /> : undefined}
              onClick={() => void updateShare(site)}
            >
              {updating ? t('wsUpdating') : t('wsUpdateNow')}
            </Button>
          ) : null}
        </div>
      ) : null}
      {progress ? <ProgressRow progress={progress} /> : null}
      {!enabled ? (
        <p role="status" className="mb-0 mt-1 text-xs text-warning">
          {t('wsOffShared')}
        </p>
      ) : null}
      {note && enabled ? (
        <p data-share-auto-note={status?.auto.code ?? ''} className="mb-0 mt-1 text-xs text-warning">
          {t(note.key, note.vars)}
        </p>
      ) : target.error && target.state === 'failed' ? (
        <p role="alert" data-share-failed={target.error.code} className="mb-0 mt-1 text-xs text-danger">
          {target.error.message}
        </p>
      ) : null}
      {enabled && target.updated_at ? (
        <div className="mt-1">
          <SettingSwitch which="auto" label={t('wsAuto')} hint={auto ? t('wsAutoHint') : undefined} checked={auto} disabled={!!busy || !signedIn} onChange={(on) => void setShareSetting(site, { auto: on })} />
          <SettingSwitch which="allow-copy" label={t('wsAllowCopies')} checked={allowCopy} disabled={!!busy || !signedIn} onChange={(on) => void setShareSetting(site, { allow_copy: on })} />
        </div>
      ) : null}
    </section>
  );
}

const SYNC_TONE: Record<SyncView['kind'], string> = {
  in_sync: 'text-success',
  waiting: 'text-fg-muted',
  offline: 'text-warning',
  signed_out: 'text-warning',
  failed: 'text-danger',
};

/** A snapshot turned into this live share: its earlier link, which leads here now, to copy. */
function RedirectedFrom({ card }: { card: ShareSiteView }) {
  const url = card.target?.redirectedFrom;
  if (!url) return null;
  const which = `${card.site.id}:redirected`;
  return (
    <div data-share-redirected={url} className="flex min-h-9 items-center gap-2 text-xs text-fg-muted" title={url}>
      <span className="min-w-0 flex-1">
        <span className="block">{t('redirectedFrom')}</span>
        <span className="block truncate">{url}</span>
      </span>
      <CopyButton which={which} url={url} onCopy={() => void copySiteLink(which, url)} />
    </div>
  );
}

/** A live share on a site: its address, how the sync stands, the changes waiting, a dashboard's data. */
export function LiveContent({ card }: { card: ShareSiteView }) {
  const busy = useShell((state) => state.sharing.busy);
  const detail = card.live;
  const target = card.target!;
  const site = card.site.id;
  const host = card.site.url ?? '';
  if (!detail) {
    return (
      <section data-share-block="content" data-share-content="live">
        <Label>{t('contentLabel')}</Label>
        {target.url && target.access !== 'link' ? <UrlRow address url={target.url} which={`${site}:url`} /> : null}
        <RedirectedFrom card={card} />
        <FoldersOf card={card} enabled />
      </section>
    );
  }
  const sync = liveSync(card.site, detail);
  const text = syncText(sync, host, ago);
  const syncing = busy === `${site}:update`;
  return (
    <section data-share-block="content" data-share-content="live">
      <Label>{t('contentLabel')}</Label>
      <UrlRow address url={detail.view_url} which={`${site}:url`} />
      <RedirectedFrom card={card} />
      <FoldersOf card={card} enabled />
      {detail.autoPending ? (
        <div role="status" data-share-auto-pending="" className="mt-0.5 flex items-start gap-1.5 text-xs text-fg-muted">
          <LoaderCircle className="mt-px size-3.5 shrink-0 animate-spin" />
          <span className="min-w-0 flex-1">{t('pubAutoPublishing', { host: hostLabel(host) })}</span>
        </div>
      ) : null}
      <div className={cn('mt-0.5 flex items-start gap-1.5 text-xs', SYNC_TONE[sync.kind])} role="status" data-share-sync={sync.kind}>
        {sync.kind === 'in_sync' ? <Check className="mt-px size-3.5 shrink-0" /> : sync.kind === 'waiting' ? <LoaderCircle className="mt-px size-3.5 shrink-0" /> : <CloudOff className="mt-px size-3.5 shrink-0" />}
        <span className="min-w-0 flex-1 break-words">
          {t(text.key, text.vars)}
          {(sync.kind === 'offline' || sync.kind === 'failed') && sync.count ? ` · ${t(sync.count === 1 ? 'pubWaitingOne' : 'pubWaiting', { count: sync.count })}` : ''}
        </span>
        {sync.kind === 'signed_out' ? (
          <button type="button" className="shrink-0 text-accent hover:underline" onClick={() => void signInSite(site, 'live')}>
            {t('pubReconnect')}
          </button>
        ) : sync.kind !== 'in_sync' ? (
          <button type="button" data-share-sync-now="" disabled={!!busy} className="shrink-0 text-accent hover:underline disabled:opacity-45" onClick={() => void updateShare(site)}>
            {syncing ? t('wsUpdating') : t('wsUpdateNow')}
          </button>
        ) : null}
      </div>
      <p className="mb-0 mt-1 text-xs text-fg-muted">{t('pubOpensThere')}</p>
      {detail.dataPublish !== null ? <PublishedData host={hostLabel(host)} showError /> : null}
    </section>
  );
}

/**
 * A dashboard shared live: its data on the site (when the rows are as of, why the last refresh failed, "Refresh
 * now" and "Stop publishing data", which asks first), or not yet, with "Publish its data". Nothing for other artifacts.
 */
export function PublishedData({ host, showError = false }: { host: string; showError?: boolean }) {
  const layers = useContext(LayersContext);
  const data = useShell((state) => state.publish.data);
  const busy = useShell((state) => state.publish.busy);
  const error = useShell((state) => state.publish.error);
  if (!data?.live) return null;
  if (!data.publish)
    return (
      <div data-publish-data="pending" className="mt-2 flex items-start gap-2 text-xs text-fg-muted">
        <span className="min-w-0 flex-1">{t('pubDataPending')}</span>
        <Button size="sm" variant="soft" className={PILL} disabled={!!busy} data-publish-data-confirm="" onClick={() => void setDataPublish(true)}>
          {t('pubDataConfirm')}
        </Button>
      </div>
    );
  return (
    <div data-publish-data="on" className="mt-2 text-xs text-fg-muted">
      <div>{data.at ? t('pubDataAsOf', { time: new Date(data.at).toLocaleString() }) : t('pubDataNone')}</div>
      {data.lastError ? <div className="text-warning">{t('pubDataFailed', { reason: data.lastError })}</div> : null}
      {showError && error ? <div role="alert" className="text-danger">{error}</div> : null}
      <div className="mt-1 flex flex-wrap justify-end gap-2">
        <Button
          size="sm"
          variant="soft"
          className={PILL}
          disabled={!!busy || data.running}
          data-publish-data-refresh=""
          icon={busy === 'data-refresh' || data.running ? <LoaderCircle className="size-3.5 animate-spin" /> : undefined}
          onClick={() => void refreshDataHere()}
        >
          {busy === 'data-refresh' || data.running ? t('pubDataRefreshing') : t('pubDataRefresh')}
        </Button>
        <Button
          size="sm"
          variant="soft"
          className={PILL}
          tone="danger"
          disabled={!!busy}
          data-publish-data-stop=""
          onClick={() =>
            layers.ask({
              title: t('pubDataStopTitle'),
              body: t('pubDataStopBody', { host }),
              ok: t('pubDataStop'),
              run: () => void setDataPublish(false),
            })
          }
        >
          {t('pubDataStop')}
        </Button>
      </div>
    </div>
  );
}
