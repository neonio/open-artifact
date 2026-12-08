/**
 * How Settings → About describes the local runtime's standing (`runtime.status`).
 */
import type { RuntimeStatus } from '@openartifactsai/protocol';
import type { Translate } from '../../i18n.ts';
import { isNewer } from '../../library/routes.ts';

export interface RuntimeStanding {
  tone: 'info' | 'success' | 'warning' | 'danger';
  text: string;
}

/** How the runtime stands, in one line, with its tone. */
export function runtimeStanding(status: RuntimeStatus, t: Translate): RuntimeStanding | null {
  const policy = status.policy.update;
  const available = status.check?.available ?? '';
  if (status.pending) return { tone: 'info', text: t('versionPending', { version: status.pending }) };
  if (available && policy !== 'off' && policy !== 'bundled' && (!status.running || isNewer(available, status.running))) {
    return { tone: 'info', text: t('updateAvailable', { version: available }) };
  }
  if (policy === 'off') return { tone: 'info', text: t('versionPolicyOff') };
  if (policy === 'bundled') return { tone: 'info', text: t('versionPolicyBundled') };
  if (status.check?.error) return { tone: 'danger', text: status.check.error };
  if (status.check) return { tone: 'success', text: t('versionUpToDate') };
  return null;
}
