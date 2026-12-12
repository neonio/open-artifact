/**
 * Signing this computer in to a site, for a card or for a site being added: the button, the code to check while the
 * person approves in the browser (`sites.signin` or `sites.add`, then `sites.add.wait`), Cancel (`sites.add.cancel`),
 * and why it failed with Try again. One box for every site and either way of sharing.
 */

import type { SiteSignInStart } from '@openartifactsai/protocol';
import { ExternalLink, Globe, LoaderCircle } from 'lucide-react';
import { Button, cn } from '@openartifactsai/ui';
import { t } from '../../../lib/i18n.ts';
import { hostLabel } from '../../../lib/publish.ts';
import type { SiteSignIn } from '../../store.ts';
import { Circle, PILL, ROW, openTab } from './parts.tsx';

/** The code to check and the approval page, while the person approves. Without `onCancel`, no Cancel (a preset site's). */
export function SignInCode({ start, which, host, onCancel }: {
  start: Pick<SiteSignInStart, 'url' | 'user_code' | 'verification_uri_complete'>;
  which: string;
  /** Where the approval is, when not the site's own address (a live sign-in, at the site's live origin). */
  host?: string | undefined;
  onCancel?: (() => void) | undefined;
}) {
  return (
    <div data-share-code={which} className="mt-2 rounded-xl border border-line p-3">
      <div className="font-medium">{t('wsCodeTitle', { host: host || hostLabel(start.url) })}</div>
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
        {onCancel ? (
          <Button size="lg" variant="ghost" onClick={onCancel}>
            {t('cancel')}
          </Button>
        ) : null}
      </div>
    </div>
  );
}

/** Why a sign-in failed, with Cancel and Try again. */
export function SignInFailed({ error, which, onCancel, onRetry }: { error: string; which: string; onCancel: () => void; onRetry: () => void }) {
  return (
    <div data-share-signin-failed={which} className="mt-2 rounded-xl border border-line p-3">
      <div role="alert" className="text-xs text-danger">
        {error}
      </div>
      <div className="mt-2.5 flex justify-end gap-2">
        <Button size="lg" variant="ghost" onClick={onCancel}>
          {t('cancel')}
        </Button>
        <Button size="lg" onClick={onRetry}>
          {t('wsTryAgain')}
        </Button>
      </div>
    </div>
  );
}

/**
 * A card's sign-in: not started (what signing in is for, and Sign in), starting, the code, or failed. `which` names
 * the site for tests and styles; `intro` says what sharing there does.
 */
export function SignInBox({ flow, host, intro, which, onStart, onCancel, compact = false, second = false }: {
  flow: SiteSignIn | undefined;
  host: string;
  intro?: string | undefined;
  which: string;
  /** A second approval on the site (live, where this computer is signed in for snapshots only): `intro` says why. */
  second?: boolean;
  onStart: () => void;
  onCancel: () => void;
  /** A line with a button, inside a card that says the rest. */
  compact?: boolean;
}) {
  if (!flow) {
    return (
      <div className={cn(ROW, compact && 'min-h-10')} data-share-signin-box={which} data-share-signin-second={second ? 'true' : undefined}>
        {compact ? null : (
          <Circle>
            <Globe className="size-4" />
          </Circle>
        )}
        <div className="min-w-0 flex-1 text-xs text-fg-muted">
          {intro ? `${intro} ` : ''}
          {second ? null : t('wsSignInHint', { host })}
        </div>
        <Button size="lg" variant="soft" className={PILL} data-share-signin={which} onClick={onStart}>
          {t('wsSignIn')}
        </Button>
      </div>
    );
  }
  switch (flow.step) {
    case 'starting':
      return (
        <div role="status" className="mt-2 flex items-center gap-2 rounded-xl border border-line p-3 text-fg-muted">
          <LoaderCircle className="size-4 animate-spin" />
          {t('wsSigningIn')}
        </div>
      );
    case 'code':
      return <SignInCode start={flow.start} which={which} host={host} onCancel={onCancel} />;
    case 'failed':
      return <SignInFailed error={flow.error} which={which} onCancel={onCancel} onRetry={onStart} />;
  }
}
