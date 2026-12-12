/**
 * The confirmation before a first share to a site, fed by `shares.facts`. One box for both ways of sharing:
 *
 * - A snapshot: what goes up and what stays here, that anyone with the link can view it, Allow copies, the terms.
 * - Live: that the site keeps the original, who this computer is signed in as, a dashboard's data (only with the
 *   person's word), the artifact's type when the site lacks it, the terms.
 *
 * Share sends `shares.start`; nothing is sent before. Turning a share into the other way has its own box
 * ({@link ConvertConfirmBox}).
 */

import type { ShareFacts, ShareStartRequest } from '@openartifactsai/protocol';
import { useEffect, useId, useRef, useState } from 'react';
import { Button } from '@openartifactsai/ui';
import { t } from '../../../lib/i18n.ts';
import { hostLabel } from '../../../lib/publish.ts';
import { convertText } from '../../../lib/share-targets.ts';
import { factsLine, leftOutLines, refusalText } from '../../../lib/web-share.ts';
import { OutLink, said } from './parts.tsx';

export type StartChoice = Omit<ShareStartRequest, 'id' | 'site'>;

function Terms({ terms, privacy }: { terms?: string | undefined; privacy?: string | undefined }) {
  if (!terms && !privacy) return null;
  return (
    <p className="mb-0 mt-2 text-xs text-fg-muted">
      {t('wsAgree')} {terms ? <OutLink href={terms}>{t('wsTermsLink')}</OutLink> : null}
      {terms && privacy ? ' · ' : null}
      {privacy ? <OutLink href={privacy}>{t('wsPrivacyLink')}</OutLink> : null}
    </p>
  );
}

function Check({ label, hint, checked, onChange, which }: { label: string; hint?: string; checked: boolean; onChange: (on: boolean) => void; which: string }) {
  return (
    <label className="mt-2 flex items-start gap-2 text-xs">
      <input type="checkbox" data-share-confirm-check={which} className="mt-0.5" checked={checked} onChange={(event) => onChange(event.target.checked)} />
      <span>
        <span className="font-medium">{label}</span>
        {hint ? <span className="block text-fg-muted">{hint}</span> : null}
      </span>
    </label>
  );
}

/**
 * The box. `title`: the artifact's (a snapshot's facts carry their own; live facts carry none, so the boot's title).
 * `site`: the site's name. `terms`/`privacy`: the site's, where the facts carry none.
 */
export function ShareConfirmBox({ facts, title, site, terms, privacy, onShare, onCancel }: {
  facts: ShareFacts;
  title: string;
  site: string;
  terms?: string | undefined;
  privacy?: string | undefined;
  onShare: (request: StartChoice) => void;
  onCancel: () => void;
}) {
  const [allowCopy, setAllowCopy] = useState(true);
  const [data, setData] = useState(false);
  const [withType, setWithType] = useState(true);
  const headingId = useId();
  const share = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    // Focus goes to Share when the control that opened this is gone (Share…). Opening a card brings this box up with
    // focus still on the card's row: it stays there, so a second Enter on the row does not share.
    const frame = requestAnimationFrame(() => {
      const active = document.activeElement;
      if (!active || active === document.body) share.current?.focus();
    });
    return () => cancelAnimationFrame(frame);
  }, []);
  const snapshot = facts.sync === 'snapshot' ? (facts.snapshot ?? null) : null;
  const live = facts.sync === 'live' ? (facts.live ?? null) : null;
  const canShare = snapshot ? snapshot.can_share : !!live;
  const submit = (): void => {
    if (!canShare) return;
    if (snapshot) onShare({ sync: 'snapshot', allow_copy: allowCopy });
    else onShare({ sync: 'live', title, ...(live?.asksForData ? { data } : {}), ...(live?.sendsType ? { withType } : {}) });
  };
  const left = snapshot ? leftOutLines(snapshot.left_out) : [];
  const counted = snapshot ? factsLine(snapshot) : null;
  return (
    <form
      data-share-confirm={facts.sync}
      data-share-confirm-site={facts.site}
      role="group"
      aria-labelledby={headingId}
      className="mt-2 rounded-xl border border-line p-3"
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      {snapshot ? (
        <>
          <div id={headingId} className="font-medium">
            {t('wsConfirmTitle', { title: snapshot.title })}
          </div>
          <div data-share-facts="" className="mt-1 text-xs text-fg-muted">
            {counted ? t(counted.key, counted.vars) : null} · {hostLabel(snapshot.endpoint)}
          </div>
          {left.length ? (
            <div data-share-left-out="" className="mt-2 text-xs text-fg-muted">
              {t('wsLeftOut')}
              <ul className="m-0 mt-0.5 list-disc pl-4">
                {left.map((line) => (
                  <li key={line.key}>{t(line.key, line.vars)}</li>
                ))}
              </ul>
            </div>
          ) : null}
          <p className="mb-0 mt-2 text-xs">{t('wsAnyoneCanView')}</p>
          {snapshot.can_share ? (
            <>
              <Check which="allow-copy" label={t('wsAllowCopy')} hint={t('wsAllowCopyHint')} checked={allowCopy} onChange={setAllowCopy} />
              <Terms terms={snapshot.terms_url ?? terms} privacy={snapshot.privacy_url ?? privacy} />
            </>
          ) : (
            <div role="alert" data-share-refusal={snapshot.refusal?.code ?? ''} className="mt-2 text-xs text-danger">
              {t('wsCannotShare', { reason: snapshot.refusal ? refusalText(snapshot.refusal, said) : t('wsFailed', { error: '' }) })}
            </div>
          )}
        </>
      ) : live ? (
        <>
          <div id={headingId} className="font-medium">
            {t('shareLiveConfirmTitle', { title, host: hostLabel(live.host) })}
          </div>
          <p className="mb-0 mt-1 text-xs text-fg-muted">{t('shareLiveConfirmBody')}</p>
          {live.guests === false ? (
            <p data-share-confirm-signed-in="" className="mb-0 mt-1 text-xs">
              {t('shareLiveSignedInOnly', { site })}
            </p>
          ) : null}
          {live.user ? <p className="mb-0 mt-1 text-xs text-fg-muted">{t('shareLiveAs', { name: live.user.name || live.user.email || '' })}</p> : null}
          {live.asksForData ? <Check which="data" label={t('shareLiveData')} hint={t('shareLiveDataHint')} checked={data} onChange={setData} /> : null}
          {live.sendsType ? <Check which="type" label={t('shareLiveType')} hint={t('shareLiveTypeHint', { host: hostLabel(live.host) })} checked={withType} onChange={setWithType} /> : null}
          <Terms terms={terms} privacy={privacy} />
        </>
      ) : (
        <div id={headingId} role="alert" className="text-xs text-danger">
          {t('wsFailed', { error: '' })}
        </div>
      )}
      <div className="mt-3 flex justify-end gap-2">
        <Button ref={canShare ? undefined : share} size="lg" onClick={onCancel}>
          {t('cancel')}
        </Button>
        {canShare ? (
          <Button ref={share} type="submit" size="lg" variant="primary" data-share-confirm-ok="">
            {t('wsShare')}
          </Button>
        ) : null}
      </div>
    </form>
  );
}

/**
 * The one confirmation before turning a share into the other way on the same site, from `ShareFacts.convert`: what
 * becomes the original, where the link people have leads, who can open it, and (back to a snapshot) what stops. Its
 * button sends `shares.start` with the other `sync`. `newLink`: back to a snapshot that never had a link of its own.
 */
export function ConvertConfirmBox({ facts, site, title, newLink, onConvert, onCancel }: {
  facts: ShareFacts;
  site: string;
  title: string;
  newLink: boolean;
  onConvert: (request: StartChoice & { sync: ShareFacts['sync'] }) => void;
  onCancel: () => void;
}) {
  const [data, setData] = useState(false);
  const [withType, setWithType] = useState(true);
  const headingId = useId();
  const ok = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const frame = requestAnimationFrame(() => ok.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, []);
  const convert = facts.convert!;
  const text = convertText(convert, site, newLink);
  const live = convert.to === 'live' ? (facts.live ?? null) : null;
  const submit = (): void => {
    if (convert.to === 'live') onConvert({ sync: 'live', title, ...(live?.asksForData ? { data } : {}), ...(live?.sendsType ? { withType } : {}) });
    else onConvert({ sync: 'snapshot' });
  };
  return (
    <form
      data-share-convert={convert.to}
      data-share-confirm-site={facts.site}
      role="group"
      aria-labelledby={headingId}
      className="mt-2 rounded-xl border border-line p-3"
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      <div id={headingId} className="font-medium">
        {t(text.title)}
      </div>
      <ul data-share-convert-lines="" className="m-0 mt-1.5 list-disc space-y-1 pl-4 text-xs">
        {text.lines.map((line) => (
          <li key={line.key} className="break-words">
            {said(line)}
          </li>
        ))}
      </ul>
      {live?.asksForData ? <Check which="data" label={t('shareLiveData')} hint={t('shareLiveDataHint')} checked={data} onChange={setData} /> : null}
      {live?.sendsType ? <Check which="type" label={t('shareLiveType')} hint={t('shareLiveTypeHint', { host: hostLabel(live.host) })} checked={withType} onChange={setWithType} /> : null}
      <div className="mt-3 flex justify-end gap-2">
        <Button size="lg" onClick={onCancel}>
          {t('cancel')}
        </Button>
        <Button ref={ok} type="submit" size="lg" variant="primary" data-share-convert-ok={convert.to}>
          {t(text.ok)}
        </Button>
      </div>
    </form>
  );
}
