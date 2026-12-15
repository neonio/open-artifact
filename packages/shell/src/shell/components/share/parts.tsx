/**
 * The Share panel's small parts, used by every card and block. The ones a site's home page also draws (the layers over
 * the panel, so Escape closes the top one only; a menu with notes; the confirm box; a row's circle; a section's label)
 * are components/CloudShare.tsx's, named here as the panel names them. The ones here read the Shell's store or open
 * what it opens: the copy button, a setting's switch, a link out.
 */

import { Check, Link } from 'lucide-react';
import { type ReactNode } from 'react';
import { Button, SwitchInput } from '@openartifactsai/ui';
import { PILL } from '../../../components/CloudShare.tsx';
import { t } from '../../../lib/i18n.ts';
import type { Said } from '../../../lib/publish.ts';
import { copyShareLink } from '../../actions.ts';
import { openExternal } from '../../bridge.ts';
import { useShell } from '../../store.ts';

export {
  ACCESS_ICON,
  ACCESS_NAME,
  ACCESS_NOTE,
  Confirm as AskBox,
  Circle,
  Label,
  LayersContext,
  LINK_TITLE,
  PanelMenu,
  PILL,
  ROLE_ICON,
  ROLE_NAME,
  ROLE_NOTE,
  ROW,
  selectTrigger,
  type AskSpec,
  type Layers,
  type PanelMenuItem,
} from '../../../components/CloudShare.tsx';

/** A message key and its values, as text. */
export const said = (what: Said): string => t(what.key, what.vars);

/** Opens an address outside the Shell (the declared host's way, else a new tab). */
export const openTab = (url: string): void => openExternal(url);

/**
 * "Copy link", then "Copied" in green for a moment. `which` names the button (a role's name for this network's links,
 * or an explicit action when `onCopy` is supplied).
 */
export function CopyButton({ which, url, label, primary, onCopy }: { which: string; url: string; label?: string; primary?: boolean; onCopy?: () => void }) {
  const copied = useShell((state) => state.share.copied === which);
  return (
    <Button
      size="lg"
      variant={primary ? "primary" : "soft"}
      icon={copied ? <Check className="size-3.5" /> : <Link className="size-3.5" />}
      className={PILL}
      tone={copied ? 'success' : undefined}
      disabled={!url}
      onClick={() => (onCopy ? onCopy() : void copyShareLink(which, url))}
    >
      {copied ? t('copied') : label ?? t('copyLink')}
    </Button>
  );
}

/** One on/off setting, off while a change runs; `which` names it for tests and styles. */
export function SettingSwitch({ label, hint, checked, disabled, onChange, which }: { label: string; hint?: string | undefined; checked: boolean; disabled?: boolean; onChange: (on: boolean) => void; which: string }) {
  return (
    <div data-share-setting={which} data-on={checked ? 'true' : 'false'}>
      <label className="flex min-h-9 cursor-default items-center gap-3 py-1">
        <span className="min-w-0 flex-1">{label}</span>
        <SwitchInput checked={checked} disabled={disabled} aria-label={label} onChange={onChange} />
      </label>
      {hint ? <div className="-mt-1 mb-1 text-xs text-fg-muted">{hint}</div> : null}
    </div>
  );
}

/** A link that opens outside the Shell. */
export function OutLink({ href, children, ...data }: { href: string; children: ReactNode } & Record<`data-${string}`, string>) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener"
      className="text-accent hover:underline"
      {...data}
      onClick={(event) => {
        event.preventDefault();
        openTab(href);
      }}
    >
      {children}
    </a>
  );
}
