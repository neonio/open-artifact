/**
 * The parts of a share dialog, shared by the Shell's Share panel (an artifact's sharing) and a site's home page (a
 * library folder's Share dialog): the menus with notes, the confirm box, the rows of the people with access, Add
 * people, general access, a role's link and Copy link. They read nothing of either page's store: each takes the share
 * view it draws as props, and what it does through {@link ShareActions} (the Shell's actions, or the folder dialog's).
 *
 * Escape closes the top layer only: the page that holds them gives {@link LayersContext} (an open menu, the confirm
 * box) and decides.
 */

import { Menu as BaseMenu } from '@base-ui/react/menu';
import type { CloudMember, GeneralAccess, ShareCloudView, ShareGuest, ShareRequest, ShareRole, ShareView, SitePeopleKind } from '@openartifactsai/protocol';
import { Building2, Check, ChevronDown, Eye, Globe, Link, Lock, MessageCircle, MoreHorizontal, Pencil, Trash2, Users } from 'lucide-react';
import { createContext, useContext, useEffect, useId, useRef, useState, type MouseEvent as ReactMouseEvent, type ReactElement, type ReactNode } from 'react';
import { Button, IconButton, TextInput, cn } from '@openartifactsai/ui';
import { Avatar } from './Account.tsx';
import { ALL_PEOPLE_KINDS, accessRequest, addMembersRequest, fieldKinds, memberOff, memberRoleRequest, parseMembers, peopleFieldWords } from '../lib/cloud.ts';
import { ago, avatarColor, initials } from '../lib/format.ts';
import { t, type MessageKey } from '../lib/i18n.ts';
import { ROLES } from '../shell/model.ts';

export const ROLE_NAME: Record<ShareRole, MessageKey> = { editor: 'roleEditor', commenter: 'roleCommenter', viewer: 'roleViewer' };
export const LINK_TITLE: Record<ShareRole, MessageKey> = { editor: 'linkEditor', commenter: 'linkCommenter', viewer: 'linkViewer' };
export const ROLE_NOTE: Record<ShareRole, MessageKey> = { editor: 'noteEditor', commenter: 'noteCommenter', viewer: 'noteViewer' };
export const ROLE_ICON: Record<ShareRole, ReactNode> = {
  editor: <Pencil className="size-4" />,
  commenter: <MessageCircle className="size-4" />,
  viewer: <Eye className="size-4" />,
};

/** What the parts do, given by the page that holds them. */
export interface ShareActions {
  /** The signed-in person's id on a site: a member `user:<id>` or the owner of that id is "(you)". */
  me: string | undefined;
  /** The link whose Copy link says Copied now (`which`). */
  copied: string | null;
  /** Copies a link (`which`: its key, for Copied). */
  copy(which: string, url: string): void;
  /** Changes the sharing, shown at once (people, general access); resolves `false` when it failed. */
  change(change: Omit<ShareRequest, 'id'>): Promise<boolean>;
  /** Changes the sharing, shown once answered (a link on or off, a link reset, a guest); resolves `false` when it failed. */
  send(change: Omit<ShareRequest, 'id'>): Promise<boolean>;
}

/** What the confirm box asks. */
export interface AskSpec {
  title: string;
  body: string;
  ok: string;
  run: () => void;
  /** The OK button is not a danger (a change, not a loss). */
  plain?: boolean;
  /** A second answer beside OK (the other of two ways to do it), not a danger. */
  alt?: { label: string; run: () => void };
}

/** What the menus and buttons tell the page that holds them, so Escape closes the top layer only. */
export interface Layers {
  /** A menu opened or closed (`reason`: Base UI's). */
  menu(id: string, open: boolean, reason?: string): void;
  ask(spec: AskSpec): void;
}

export const LayersContext = createContext<Layers>({ menu: () => {}, ask: (spec) => spec.run() });

/** One row of a panel menu: a label, a note under it, a tick for the current choice. */
export interface PanelMenuItem {
  key: string;
  label: string;
  sub?: string;
  checked?: boolean;
  disabled?: boolean;
  danger?: boolean;
  run: () => void;
}

/**
 * A menu of the panel: under its trigger, its rows with notes.
 *
 * Base UI opens a menu on the mouse's press, in the next animation frame. A page that draws no frames (a tab behind
 * another, such as the Shell's while the site's sign-in page is open in the browser) never gets there, so the press
 * opened nothing while a key did. The click that ends a press opens it then, and the press's own opening, should it
 * come later, is passed over: it was done.
 */
export function PanelMenu({ trigger, items, align = 'end' }: { trigger: ReactElement<Record<string, unknown>>; items: PanelMenuItem[]; align?: 'start' | 'end' }) {
  const layers = useContext(LayersContext);
  const id = useId();
  const [open, setOpen] = useState(false);
  const openRef = useRef(open);
  openRef.current = open;
  /** The press on the trigger that should open the menu, until its click; then the press the click opened it for. */
  const press = useRef<Event | null>(null);
  const done = useRef<Event | null>(null);
  useEffect(() => () => layers.menu(id, false), [layers, id]);
  const radio = items.some((item) => item.checked !== undefined);
  const change = (next: boolean, reason?: string): void => {
    setOpen(next);
    layers.menu(id, next, reason);
  };
  return (
    <BaseMenu.Root
      open={open}
      modal={false}
      onOpenChange={(next, details) => {
        // The opening of a press whose click opened the menu already (or that the person has closed since).
        if (next && details.event && details.event === done.current) return;
        change(next, details.reason);
      }}
    >
      <BaseMenu.Trigger
        render={trigger}
        onMouseDown={(event: ReactMouseEvent) => {
          press.current = event.button === 0 && !openRef.current ? event.nativeEvent : null;
        }}
        onClick={(event: ReactMouseEvent) => {
          const pressed = press.current;
          press.current = null;
          if (!pressed || event.detail === 0 || openRef.current) return;
          done.current = pressed;
          change(true, 'trigger-press');
        }}
      />
      <BaseMenu.Portal>
        <BaseMenu.Positioner side="bottom" align={align} sideOffset={6} collisionPadding={12} className="z-[1001]">
          <BaseMenu.Popup
            data-share-menu=""
            className="min-w-[200px] max-w-[min(340px,calc(100vw-24px))] rounded-xl bg-surface p-1.5 text-[13px] text-fg shadow-popup outline-none transition-opacity duration-100 data-[ending-style]:opacity-0 data-[starting-style]:opacity-0"
          >
            {items.map((item) => (
              <BaseMenu.Item
                key={item.key}
                disabled={item.disabled}
                onClick={item.run}
                {...(radio ? { role: 'menuitemradio', 'aria-checked': !!item.checked } : {})}
                className="flex w-full cursor-default select-none items-center gap-4 rounded-lg py-2 pl-3 pr-2.5 text-left outline-none data-[highlighted]:bg-hover data-[disabled]:opacity-45"
              >
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className={cn('truncate', item.danger && 'text-danger')}>{item.label}</span>
                  {item.sub ? <span className="text-xs text-fg-muted">{item.sub}</span> : null}
                </span>
                {radio ? <span className="flex w-[18px] shrink-0 justify-center text-accent">{item.checked ? <Check className="size-4" /> : null}</span> : null}
              </BaseMenu.Item>
            ))}
          </BaseMenu.Popup>
        </BaseMenu.Positioner>
      </BaseMenu.Portal>
    </BaseMenu.Root>
  );
}

/** The confirm box, over the whole panel (or dialog: its nearest positioned box). */
export function Confirm({ spec, onDone }: { spec: AskSpec; onDone: (yes: boolean | 'alt') => void }) {
  const cancel = useRef<HTMLButtonElement>(null);
  // After the menu that asked hands focus back to its trigger.
  useEffect(() => {
    const frame = requestAnimationFrame(() => cancel.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, []);
  return (
    <div
      role="alertdialog"
      aria-modal="true"
      aria-label={spec.title}
      className="absolute inset-0 z-[2] grid place-items-center rounded-2xl bg-surface/85 p-5 backdrop-blur-[2px]"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onDone(false);
      }}
    >
      <div className="w-full max-w-[360px] rounded-xl bg-surface p-[18px] shadow-popup">
        <h3 className="m-0 mb-1.5 text-[15px] font-semibold">{spec.title}</h3>
        <p className="m-0 mb-4 text-fg-muted">{spec.body}</p>
        <div className="flex flex-wrap justify-end gap-2">
          <Button ref={cancel} size="lg" data-ask-cancel="" onClick={() => onDone(false)}>
            {t('cancel')}
          </Button>
          {spec.alt ? (
            <Button size="lg" data-ask-alt="" onClick={() => onDone('alt')}>
              {spec.alt.label}
            </Button>
          ) : null}
          <Button size="lg" data-ask-ok="" variant={spec.plain ? 'primary' : 'danger'} onClick={() => onDone(true)}>
            {spec.ok}
          </Button>
        </div>
      </div>
    </div>
  );
}

// ---- small parts ---------------------------------------------------------------------------------------------------

export function Label({ children }: { children: ReactNode }) {
  return <div className="mb-2 mt-[18px] text-[13px] text-fg-muted">{children}</div>;
}

export function Circle({ children, dim }: { children: ReactNode; dim?: boolean }) {
  return <div className={cn('grid size-9 shrink-0 place-items-center rounded-full bg-surface-2 text-fg', dim && 'opacity-50')}>{children}</div>;
}

export const ROW = 'flex min-h-12 items-center gap-3 py-1';
/** A pill's size and text, with `variant="soft"` (its grey fill): Copy link, Sign in, Share and the like. */
export const PILL = 'px-3 text-[13px]';

/** "Copy link", then "Copied" in green for a moment. */
export function CopyLinkButton({ which, url, share, label, primary }: { which: string; url: string; label?: string; primary?: boolean; share: Pick<ShareActions, 'copied' | 'copy'> }) {
  const copied = share.copied === which;
  return (
    <Button
      size="lg"
      variant={primary ? "primary" : "soft"}
      icon={copied ? <Check className="size-3.5" /> : <Link className="size-3.5" />}
      className={PILL}
      tone={copied ? 'success' : undefined}
      disabled={!url}
      onClick={() => share.copy(which, url)}
    >
      {copied ? t('copied') : label ?? t('copyLink')}
    </Button>
  );
}

/**
 * A select-looking button that opens a panel menu: its value and a chevron. `wide` (a row's title) pulls the button
 * left by its own padding (`lg`'s `px-3`), so its value starts where the line under it does.
 */
export function selectTrigger(label: string, props: Record<string, unknown> = {}, wide = false): ReactElement<Record<string, unknown>> {
  return (
    <Button
      size="lg"
      variant="ghost"
      className={cn('gap-1.5 font-normal data-[popup-open]:bg-hover', wide && '-ml-3 max-w-full font-medium')}
      {...props}
    >
      <span className="truncate">{label}</span>
      <ChevronDown className="size-3.5 shrink-0 text-fg-muted" />
    </Button>
  );
}

/**
 * A role's link: Copy link when on, Turn on when off, and its ⋯ menu (turn off, reset; and the tailnet address of a
 * link shared on this computer's network). `manage`: false for someone who may only see it (no Turn on, no menu).
 */
export function LinkRow({ role, view, share, manage = true }: { role: ShareRole; view: ShareView; share: ShareActions; manage?: boolean }) {
  const layers = useContext(LayersContext);
  const link = view.links[role];
  if (!link || (!manage && (!link.on || !link.url))) return null;
  const tailnet = view.lan && view.tailnet ? view.tailnet.links[role] : undefined;
  const items: PanelMenuItem[] = [
    ...(link.on && tailnet
      ? [{ key: 'tailnet', label: t('copyTailnet'), sub: t('copyTailnetNote', { address: view.tailnet!.address }), run: () => share.copy(role, tailnet) }]
      : []),
    link.on
      ? { key: 'off', label: t('turnOffLink'), sub: t('turnOffNote'), run: () => void share.send({ links: { [role]: false } }) }
      : { key: 'on', label: t('turnOnLink'), run: () => void share.send({ links: { [role]: true } }) },
    {
      key: 'reset',
      label: t('resetLink'),
      sub: t('resetNote'),
      danger: true,
      run: () =>
        layers.ask({
          title: t('resetTitle', { role: t(LINK_TITLE[role]) }),
          body: t('resetBody'),
          ok: t('resetLink'),
          run: () => void share.send({ reset: [role] }),
        }),
    },
  ];
  return (
    <div className={ROW} title={link.on ? link.url : undefined} data-share-link={role}>
      <Circle dim={!link.on}>{ROLE_ICON[role]}</Circle>
      <div className={cn('min-w-0 flex-1', !link.on && 'opacity-50')}>
        <div className="truncate">{t(LINK_TITLE[role])}</div>
        <div className="truncate text-xs text-fg-muted">{link.on ? t(ROLE_NOTE[role]) : t('linkOff')}</div>
      </div>
      {link.on ? (
        <CopyLinkButton which={role} url={link.url ?? ''} share={share} />
      ) : manage ? (
        <Button size="lg" variant="soft" className={PILL} onClick={() => void share.send({ links: { [role]: true } })}>
          {t('turnOn')}
        </Button>
      ) : null}
      {manage ? (
        <PanelMenu
          items={items}
          trigger={<IconButton label={t('moreFor', { role: t(LINK_TITLE[role]) })} title={t('more')} noTooltip size="lg" icon={<MoreHorizontal className="size-4" />} />}
        />
      ) : null}
    </div>
  );
}

// ---- sharing on a site ----------------------------------------------------------------------------------------------

export const ACCESS_NAME: Record<GeneralAccess, MessageKey> = { restricted: 'accessRestricted', link: 'accessLink', public: 'accessPublic' };
export const ACCESS_NOTE: Record<GeneralAccess, MessageKey> = { restricted: 'accessRestrictedSub', link: 'accessLinkSub', public: 'accessPublicSub' };
export const ACCESS_ICON: Record<GeneralAccess, ReactNode> = {
  restricted: <Lock className="size-4" />,
  link: <Link className="size-4" />,
  public: <Globe className="size-4" />,
};

/** The owner on a site: their avatar, name and email, "(you)" when it is the person looking. */
export function CloudOwnerRow({ cloud, share }: { cloud: Pick<ShareCloudView, 'owner'>; share: Pick<ShareActions, 'me'> }) {
  const owner = cloud.owner;
  return (
    <div className={ROW} data-share-owner="">
      <Avatar id={owner.id} name={owner.name} avatar={owner.avatar} size={36} />
      <div className="min-w-0 flex-1">
        <div className="truncate">
          {owner.name}
          {share.me === owner.id ? <span className="text-fg-muted"> {t('you')}</span> : null}
        </div>
        {owner.email ? <div className="truncate text-xs text-fg-muted">{owner.email}</div> : null}
      </div>
      <span className="inline-flex h-8 items-center px-2.5 text-fg-subtle">{t('owner')}</span>
    </div>
  );
}

/**
 * One person, address, domain or group something is shared with: their role menu and Remove access (`canManage`),
 * whose confirm box says `removeBody` (by default, that they lose access to the artifact). One of a kind the site does
 * not share with (`kinds`; by default every kind) is greyed, says so, and offers Remove only: the site keeps them and
 * gives them nothing.
 */
export function MemberRow({
  member,
  canManage,
  share,
  removeBody,
  kinds = ALL_PEOPLE_KINDS,
}: {
  member: CloudMember;
  canManage: boolean;
  share: Pick<ShareActions, 'me' | 'change'>;
  removeBody?: string;
  kinds?: readonly SitePeopleKind[];
}) {
  const layers = useContext(LayersContext);
  const label = member.kind === 'domain' ? t('memberDomain', { domain: member.label.replace(/^@/, '') }) : member.label;
  const off = memberOff(member, kinds) ?? (member.inactive ? 'inactiveGrant' : null);
  const sub = off ? t(off) : member.pending ? t('memberPending') : member.kind === 'group' ? t('memberGroup') : member.email && member.email !== member.label ? member.email : '';
  const picture =
    member.kind === 'domain' ? <Circle dim={!!off}><Building2 className="size-4" /></Circle>
    : member.kind === 'group' ? <Circle dim={!!off}><Users className="size-4" /></Circle>
    : <span className={cn((member.pending || off) && 'opacity-55 grayscale')}><Avatar id={member.id} name={member.label} avatar={member.avatar} size={36} /></span>;
  const remove = () =>
    layers.ask({
      title: t('removeTitle', { name: label }),
      body: removeBody ?? t('removeMemberBody'),
      ok: t('remove'),
      run: () => void share.change(memberRoleRequest(member.id, null)),
    });
  return (
    <div className={ROW} data-share-member={member.id} data-share-member-off={off ? 'true' : undefined}>
      {picture}
      <div className={cn('min-w-0 flex-1', off && 'text-fg-muted')}>
        <div className={cn('truncate', off && 'line-through decoration-fg-subtle')}>
          {label}
          {share.me && member.id === `user:${share.me}` ? <span className="text-fg-muted"> {t('you')}</span> : null}
        </div>
        {sub ? <div className={cn('text-xs', off ? 'text-warning' : 'truncate text-fg-muted')} data-share-member-sub="">{sub}</div> : null}
      </div>
      {off && canManage ? (
        <IconButton label={t('removeGuest', { name: label })} title={t('remove')} noTooltip size="lg" icon={<Trash2 className="size-4" />} data-share-member-remove={member.id} onClick={remove} />
      ) : off ? null : canManage ? (
        <PanelMenu
          trigger={selectTrigger(t(ROLE_NAME[member.role]), { 'aria-label': t('changeRole', { name: label }) })}
          items={[
            ...ROLES.map((role) => ({
              key: role,
              label: t(ROLE_NAME[role]),
              sub: t(ROLE_NOTE[role]),
              checked: role === member.role,
              run: () => {
                if (role !== member.role) void share.change(memberRoleRequest(member.id, role));
              },
            })),
            {
              key: 'remove',
              label: t('removeAccess'),
              danger: true,
              run: remove,
            },
          ]}
        />
      ) : (
        <span className="inline-flex h-8 items-center px-2.5 text-fg-subtle">{t(ROLE_NAME[member.role])}</span>
      )}
    </div>
  );
}

/**
 * Someone who came in through a link: their initials, online or when last seen (or that their link is off), their role
 * (a menu of the roles whose link is on, with `links` and `pick`; else as words), and Remove, which asks first and says
 * `removeBody`.
 */
export function GuestRow({
  guest,
  remove,
  removeBody,
  links,
  pick,
}: {
  guest: ShareGuest;
  remove: () => void;
  removeBody: string;
  links?: ShareView['links'];
  pick?: (role: ShareRole) => void;
}) {
  const layers = useContext(LayersContext);
  const status = guest.online ? t('online') : guest.active ? t('seenAgo', { when: ago(guest.seen ?? guest.joined) }) : t('guestPaused');
  return (
    <div className={ROW} data-share-guest={guest.id}>
      <div
        className={cn('relative grid size-9 shrink-0 place-items-center rounded-full text-[13px] font-semibold text-white', !guest.active && 'opacity-55 grayscale')}
        style={{ background: avatarColor(guest.id) }}
      >
        {initials(guest.name)}
        {guest.online ? <span aria-hidden className="absolute -bottom-px -right-px size-2.5 rounded-full border-2 border-surface bg-success" /> : null}
      </div>
      <div className={cn('min-w-0 flex-1', !guest.active && 'opacity-70')}>
        <div className="truncate">{guest.name}</div>
        <div className={cn('truncate text-xs', guest.online ? 'text-success' : 'text-fg-muted')}>{status}</div>
      </div>
      {links && pick ? (
        <PanelMenu
          trigger={selectTrigger(t(ROLE_NAME[guest.role]), { 'aria-label': t('changeRole', { name: guest.name }) })}
          items={ROLES.map((role) => {
            const on = !!links[role]?.on;
            return {
              key: role,
              label: t(ROLE_NAME[role]),
              ...(on ? {} : { sub: t('roleLinkOff') }),
              checked: role === guest.role,
              disabled: !on,
              run: () => {
                if (role !== guest.role) pick(role);
              },
            };
          })}
        />
      ) : (
        <span className="inline-flex h-8 items-center px-2.5 text-fg-subtle">{t(ROLE_NAME[guest.role])}</span>
      )}
      <IconButton
        label={t('removeGuest', { name: guest.name })}
        title={t('remove')}
        noTooltip
        size="lg"
        icon={<Trash2 className="size-4" />}
        data-share-guest-remove={guest.id}
        onClick={() => layers.ask({ title: t('removeTitle', { name: guest.name }), body: removeBody, ok: t('remove'), run: remove })}
      />
    </div>
  );
}

/**
 * "Add people": email addresses or `@domain`s, as far as the site allows them (`kinds`; by default every kind), the
 * role they get (`roles`: the ones the site offers), and Add. An entry of a kind the site does not share with is
 * refused here, before anything is asked of the site; a site that shares with nobody by name has no field, one line
 * instead.
 */
export function AddPeople({ share, roles = ROLES, kinds = ALL_PEOPLE_KINDS }: { share: Pick<ShareActions, 'change'>; roles?: readonly ShareRole[]; kinds?: readonly SitePeopleKind[] }) {
  const [text, setText] = useState('');
  const [role, setRole] = useState<ShareRole>(roles[0] ?? 'viewer');
  const [invalid, setInvalid] = useState('');
  const [busy, setBusy] = useState(false);
  const field = fieldKinds(kinds);
  const words = peopleFieldWords(field);
  if (field === 'none') {
    return (
      <p data-share-people-none="" className="mb-0 mt-3 text-xs text-fg-muted">
        {t('peopleNone')}
      </p>
    );
  }
  const submit = async (): Promise<void> => {
    const { members, invalid: bad, refused } = parseMembers(text, kinds);
    if (bad.length) return setInvalid(t(words.invalid, { entries: bad.join(', ') }));
    if (refused.length) return setInvalid(t(words.refused, { entries: refused.join(', ') }));
    if (!members.length || busy) return;
    setInvalid('');
    setBusy(true);
    const ok = await share.change(addMembersRequest(members, role));
    setBusy(false);
    if (ok) setText('');
  };
  return (
    <form
      className="mt-3"
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      <div className="flex items-center gap-1.5">
        <TextInput
          value={text}
          type="text"
          inputMode="email"
          autoComplete="off"
          spellCheck={false}
          aria-label={t('addPeople')}
          data-share-add-people={field}
          placeholder={t(words.placeholder)}
          className="h-8 min-w-0 flex-1 text-[13px]"
          onChange={(event) => {
            setText(event.target.value);
            if (invalid) setInvalid('');
          }}
        />
        <PanelMenu
          trigger={selectTrigger(t(ROLE_NAME[role]), { 'aria-label': t('roleFor') })}
          items={roles.map((r) => ({ key: r, label: t(ROLE_NAME[r]), sub: t(ROLE_NOTE[r]), checked: r === role, run: () => setRole(r) }))}
        />
        <Button type="submit" size="lg" variant="primary" disabled={busy || !text.trim()}>
          {t('add')}
        </Button>
      </div>
      {invalid ? (
        <div role="alert" data-share-add-error="" className="mt-1.5 text-xs text-danger">
          {invalid}
        </div>
      ) : words.hint ? (
        <div data-share-add-hint="" className="mt-1.5 text-xs text-fg-muted">
          {t(words.hint)}
        </div>
      ) : null}
    </form>
  );
}

/**
 * General access on a site: the choices `options` (an artifact: Restricted, anyone with the link, or public as a
 * viewer; a folder: the first two), each with its name and note (`names`, `notes`: other words for some, such as
 * "Anyone signed in with the link" on a site whose links need a signed-in person). `canManage`: false shows it as words
 * only.
 */
export function CloudAccess({
  access,
  options,
  share,
  canManage = true,
  names = {},
  notes = {},
}: {
  access: GeneralAccess;
  options: readonly GeneralAccess[];
  share: Pick<ShareActions, 'change'>;
  canManage?: boolean;
  names?: Partial<Record<GeneralAccess, MessageKey>>;
  notes?: Partial<Record<GeneralAccess, MessageKey>>;
}) {
  const note = (option: GeneralAccess): string => t(notes[option] ?? ACCESS_NOTE[option]);
  const name = (option: GeneralAccess): string => t(names[option] ?? ACCESS_NAME[option]);
  return (
    <div className={cn(ROW, 'items-start')} data-share-access={access}>
      <Circle>{ACCESS_ICON[access]}</Circle>
      <div className="min-w-0 flex-1 pt-0.5">
        {canManage ? (
          <PanelMenu
            align="start"
            trigger={selectTrigger(name(access), { 'aria-label': t('generalAccess') }, true)}
            items={options.map((option) => ({
              key: option,
              label: name(option),
              sub: note(option),
              checked: option === access,
              run: () => {
                if (option !== access) void share.change(accessRequest(option));
              },
            }))}
          />
        ) : (
          <div className="flex min-h-8 items-center font-medium">{name(access)}</div>
        )}
        <div className="break-words text-xs text-fg-muted">{note(access)}</div>
      </div>
    </div>
  );
}
