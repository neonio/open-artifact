/**
 * The Share tab when a site's own Shell shows the artifact: the same blocks as a card of the local Share tab (people,
 * general access, links), read from and changed through the site's `artifact.share`, then the site's two settings and
 * separate actions for the address and a viewer invitation.
 */

import { viewerInvite } from '@openartifactsai/protocol';
import type { GeneralAccess, ShareCloudView, ShareView } from '@openartifactsai/protocol';
import { SwitchInput } from '@openartifactsai/ui';
import { accessRequest, peopleKindsOf, roleOf, settingRequest, showsRoleLinks } from '../../../lib/cloud.ts';
import { t } from '../../../lib/i18n.ts';
import { changeCloudShare, refreshShare } from '../../actions.ts';
import { useAgentName } from '../../hooks.ts';
import { ROLES } from '../../model.ts';
import { useShell } from '../../store.ts';
import { AccessBlock, SiteAccess } from './blocks/Access.tsx';
import { LinkRow, LinksBlock } from './blocks/Links.tsx';
import { PeopleBlock, type ShareChange } from './blocks/People.tsx';
import { CopyButton, Label, ROLE_NAME } from './parts.tsx';

const ACCESS_LEVELS: readonly GeneralAccess[] = ['restricted', 'link', 'public'];

/** One on/off setting. */
function SettingRow({ label, checked, onChange }: { label: string; checked: boolean; onChange: (on: boolean) => void }) {
  return (
    <label className="flex min-h-9 cursor-default items-center gap-3 py-1">
      <span className="min-w-0 flex-1">{label}</span>
      <SwitchInput checked={checked} aria-label={label} onChange={onChange} />
    </label>
  );
}

export function CloudShareTab({ view, cloud }: { view: ShareView; cloud: ShareCloudView }) {
  const agent = useAgentName();
  const role = useShell((state) => roleOf(state.boot));
  // The kinds of people this site shares with by name (`OA_SHARE_PEOPLE`); a host that does not say allows every kind.
  const kinds = useShell((state) => state.boot?.cloud?.people);
  const change: ShareChange = (request) => changeCloudShare(request);
  const invite = viewerInvite(cloud.access, view.links);
  const inherited = !!cloud.inherited?.length;
  const links = ROLES.filter((r) => cloud.canManage || (view.links[r]?.on && view.links[r]?.url));
  return (
    <>
      <PeopleBlock view={view} change={change} kinds={peopleKindsOf(kinds)} />
      <AccessBlock direct={inherited}>
        <SiteAccess current={cloud.access} choices={ACCESS_LEVELS} signedIn={cloud.signIn === true}
          onPick={cloud.canManage ? (access) => void change(accessRequest(access)) : undefined} />
      </AccessBlock>
      {showsRoleLinks(cloud.access) && links.length ? (
        <LinksBlock>
          {links.map((r) => (
            <LinkRow key={r} role={r} view={view} change={(request) => refreshShare(request)} />
          ))}
        </LinksBlock>
      ) : null}
      {cloud.canManage ? (
        <>
          <Label>{t('shareSettings')}</Label>
          <SettingRow label={t('viewersCanExport')} checked={cloud.settings.viewersCanExport} onChange={(on) => void change(settingRequest('viewersCanExport', on))} />
          <SettingRow label={t('editorsCanAsk', { agent })} checked={cloud.settings.editorsCanAskAgent} onChange={(on) => void change(settingRequest('editorsCanAskAgent', on))} />
        </>
      ) : (
        <>
          <p className="mb-0 mt-2 text-fg-muted">{t('yourRole', { role: role === 'owner' ? t('owner') : t(ROLE_NAME[role]) })}</p>
          <p className="mb-0 mt-1 text-xs text-fg-muted">{t('onlyOwnerShares')}</p>
        </>
      )}
      {cloud.access === 'link' && <p className="mb-0 mt-3 text-xs text-fg-muted">{t('addressHint')}</p>}
      <div className="mt-3 flex flex-wrap justify-end gap-2" data-share-copy="">
        <CopyButton which="cloud" url={cloud.url} label={t('copyArtifactAddress')} />
        {invite && <CopyButton primary which="viewer-invite" url={invite} label={t('copyViewerInvite')} />}
      </div>
    </>
  );
}
