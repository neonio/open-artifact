/**
 * The Share tab on this computer: one card per site, in the sites' fixed order (this network, the official site, then
 * the sites added here), from `GET shares`. Every card is one row until the person opens it (`sharing.open`): its state
 * is in the row, so nothing is hidden behind a card. Under the cards, one line per share left on a site turned off,
 * then "Add a site…" and "Manage sites".
 */

import { SiteIcon } from '@openartifactsai/library-page';
import { LOCAL_SITE, type SiteCaps } from '@openartifactsai/protocol';
import { Check, Globe, LoaderCircle, Plus, TriangleAlert } from 'lucide-react';
import { useContext, useId, useState } from 'react';
import { Button, TextInput } from '@openartifactsai/ui';
import { t } from '../../../lib/i18n.ts';
import { checkHostAddress, hostLabel } from '../../../lib/publish.ts';
import { lingeringLines, type LingeringLine } from '../../../lib/share-targets.ts';
import { offersSwitch } from '../../model.ts';
import { addSite, closeAddSite, copySiteLink, openAddSite, probeSite, stopShare } from '../../share-actions.ts';
import { useShell } from '../../store.ts';
import { CopyButton, LayersContext, OutLink, ROW } from './parts.tsx';
import { SignInCode, SignInFailed } from './SignIn.tsx';
import { TargetCard } from './TargetCard.tsx';

/** "Still shared on …": the link to copy and Stop sharing. */
function LingeringRow({ line }: { line: LingeringLine }) {
  const layers = useContext(LayersContext);
  const busy = useShell((state) => state.sharing.busy);
  const error = useShell((state) => state.sharing.errors[line.site] ?? '');
  const which = `${line.site}:lingering`;
  return (
    <div data-share-lingering={line.site}>
      <div className={ROW}>
        <TriangleAlert className="size-4 shrink-0 text-warning" />
        <div className="min-w-0 flex-1">
          <div className="truncate">{t(line.sync === 'live' ? 'lingeringLive' : 'lingering', { site: line.name })}</div>
          {line.url ? <div className="truncate text-xs text-fg-muted">{line.url}</div> : null}
        </div>
        {line.url ? <CopyButton which={which} url={line.url} label={t(line.sync === 'live' ? 'copyArtifactAddress' : 'copyLink')} onCopy={() => void copySiteLink(which, line.url!)} /> : null}
        <Button
          size="lg"
          variant="ghost"
          tone="danger"
          disabled={!!busy}
          data-share-lingering-stop={line.site}
          onClick={() =>
            layers.ask({
              title: t('stopTitleSite', { site: line.name }),
              body: line.sync === 'live' ? t('unpubBody', { host: line.name }) : t('wsStopBody'),
              ok: t('wsStop'),
              run: () => void stopShare(line.site),
            })
          }
        >
          {t('wsStop')}
        </Button>
      </div>
      {error ? (
        <div role="alert" className="text-xs text-danger">
          {error}
        </div>
      ) : null}
    </div>
  );
}

/** What a site offers, one line each. */
function offersOf(caps: SiteCaps): string[] {
  const lines: string[] = [];
  if (caps.snapshot) lines.push(t('siteOffersSnapshot'));
  if (caps.live) lines.push(t('siteOffersLive'));
  if (!lines.length) lines.push(t('siteOffersNothing'));
  return lines;
}

/** The address form: type it, Check. */
function AddForm({ address, error }: { address: string; error: string }) {
  const [text, setText] = useState(address);
  const id = useId();
  const checked = checkHostAddress(text);
  return (
    <form
      data-share-add-form=""
      className="mt-2 rounded-xl border border-line p-3"
      onSubmit={(event) => {
        event.preventDefault();
        void probeSite(text);
      }}
    >
      <label htmlFor={id} className="mb-1 block text-xs font-medium">
        {t('pubAddress')}
      </label>
      <TextInput
        id={id}
        autoFocus
        value={text}
        type="text"
        inputMode="url"
        autoComplete="url"
        spellCheck={false}
        placeholder={t('pubAddressPlaceholder')}
        className="h-8 w-full text-[13px]"
        onChange={(event) => setText(event.target.value)}
      />
      <div className="mt-1 text-xs text-fg-muted">{t('pubAddressHint')}</div>
      {checked.ok && checked.insecure ? (
        <div className="mt-1 flex items-start gap-1.5 text-xs text-warning">
          <TriangleAlert className="mt-px size-3.5 shrink-0" />
          {t('pubInsecureWarning')}
        </div>
      ) : null}
      {error ? (
        <div role="alert" className="mt-2 text-xs text-danger">
          {error}
        </div>
      ) : null}
      <div className="mt-3 flex justify-end gap-2">
        <Button size="lg" onClick={() => closeAddSite()}>
          {t('cancel')}
        </Button>
        <Button type="submit" size="lg" variant="primary" data-share-add-check="" disabled={!text.trim()}>
          {t('addSiteCheck')}
        </Button>
      </div>
    </form>
  );
}

/** What the site at the address is and offers, before it is added: its name, what it offers, its terms, where it goes. */
function AddProbed() {
  const add = useShell((state) => state.sharing.add);
  const [name, setName] = useState(add.step === 'probed' ? add.probe.suggestedName : '');
  const id = useId();
  if (add.step !== 'probed') return null;
  const { probe } = add;
  const host = hostLabel(probe.url);
  return (
    <form
      data-share-add-probed={host}
      className="mt-2 rounded-xl border border-line p-3"
      onSubmit={(event) => {
        event.preventDefault();
        if (!probe.known) void addSite(name);
      }}
    >
      <div className="flex items-center gap-2.5">
        <span className="grid size-8 shrink-0 place-items-center rounded-full bg-surface-2">
          <SiteIcon site={probe} size={20} className="size-5 rounded text-accent" fallback={<Globe className="size-4" />} />
        </span>
        <div className="min-w-0 flex-1">
          <div className="truncate font-medium" data-share-add-name="">
            {probe.name}
          </div>
          <div className="truncate text-xs text-fg-muted">{host}</div>
        </div>
      </div>
      <div className="mt-2 text-xs">
        {t('addSiteOffers')}
        <ul className="m-0 mt-0.5 list-disc pl-4 text-fg-muted" data-share-add-offers="">
          {offersOf(probe.caps).map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      </div>
      <p data-share-add-uploads="" className="mb-0 mt-2 text-xs">
        {t('addSiteUploads', { host })}
      </p>
      {probe.terms_url || probe.privacy_url ? (
        <p className="mb-0 mt-1 text-xs text-fg-muted">
          {probe.terms_url ? <OutLink href={probe.terms_url}>{t('wsTermsLink')}</OutLink> : null}
          {probe.terms_url && probe.privacy_url ? ' · ' : null}
          {probe.privacy_url ? <OutLink href={probe.privacy_url}>{t('wsPrivacyLink')}</OutLink> : null}
        </p>
      ) : null}
      {probe.insecure || add.insecure ? <p className="mb-0 mt-1 text-xs text-warning">{t('pubInsecureWarning')}</p> : null}
      {probe.known ? (
        <p role="status" className="mb-0 mt-2 text-xs text-fg-muted">
          {t('addSiteKnown')}
        </p>
      ) : (
        <>
          <label htmlFor={id} className="mb-1 mt-3 block text-xs font-medium">
            {t('pubName')}
          </label>
          <TextInput id={id} value={name} type="text" autoComplete="off" spellCheck={false} className="h-8 w-40 text-[13px]" onChange={(event) => setName(event.target.value)} />
        </>
      )}
      {add.error ? (
        <div role="alert" className="mt-2 text-xs text-danger">
          {add.error}
        </div>
      ) : null}
      <div className="mt-3 flex justify-end gap-2">
        <Button size="lg" onClick={() => closeAddSite()}>
          {t('cancel')}
        </Button>
        {probe.known ? null : (
          <Button type="submit" size="lg" variant="primary" data-share-add-ok="">
            {t('addSiteApprove')}
          </Button>
        )}
      </div>
    </form>
  );
}

/** "Add a site…" and where it stands. */
function AddSite() {
  const add = useShell((state) => state.sharing.add);
  const manage = useShell((state) => offersSwitch(state.host));
  const row = (
    <div className="mt-3 flex items-center gap-3">
      <button type="button" data-share-add="" className="inline-flex items-center gap-1.5 text-accent hover:underline" onClick={() => openAddSite()}>
        <Plus className="size-3.5" />
        {t('addSite')}
      </button>
      <span className="flex-1" />
      {manage ? (
        <a
          href="/#settings/sharing"
          data-share-manage-sites=""
          className="text-xs text-accent hover:underline"
          onClick={(event) => {
            event.preventDefault();
            location.href = '/#settings/sharing';
          }}
        >
          {t('manageSites')}
        </a>
      ) : null}
    </div>
  );
  switch (add.step) {
    case 'closed':
      return row;
    case 'done':
      return (
        <>
          <div role="status" data-share-add-done={add.site} className="mt-2 flex items-center gap-2 text-xs text-success">
            <Check className="size-3.5 shrink-0" />
            {t('addSiteAdded', { name: add.name })}
          </div>
          {row}
        </>
      );
    case 'form':
      return <AddForm address={add.address} error={add.error} />;
    case 'probing':
    case 'starting':
      return (
        <div role="status" className="mt-2 flex items-center gap-2 rounded-xl border border-line p-3 text-fg-muted">
          <LoaderCircle className="size-4 animate-spin" />
          {add.step === 'probing' ? t('addSiteChecking') : t('wsSigningIn')}
        </div>
      );
    case 'probed':
      return <AddProbed key={add.probe.url} />;
    case 'code':
      return <SignInCode start={add.start} which="add" onCancel={() => closeAddSite()} />;
    case 'failed':
      return <SignInFailed error={add.error} which="add" onCancel={() => closeAddSite()} onRetry={() => void probeSite(add.address)} />;
  }
}

/** The cards, the lingering shares, adding a site. */
export function ShareTargets() {
  const view = useShell((state) => state.sharing.view);
  const panelError = useShell((state) => state.sharing.errors[''] ?? '');
  if (!view) {
    return panelError ? (
      <div role="alert" className="mt-3 text-xs text-danger">
        {panelError}
      </div>
    ) : (
      <div className="py-3 text-xs text-fg-muted">{t('loading')}</div>
    );
  }
  const lingering = lingeringLines(view);
  return (
    <div data-share-targets="" className="mt-2">
      {view.sites.map((card) => (
        <TargetCard key={card.site.id} card={card} enabled={view.enabled || card.site.id === LOCAL_SITE} ended={view.ended?.[card.site.id]} />
      ))}
      {lingering.length ? (
        <section data-share-lingering-list="" className="mt-3">
          {lingering.map((line) => (
            <LingeringRow key={line.site} line={line} />
          ))}
        </section>
      ) : null}
      <AddSite />
    </div>
  );
}
