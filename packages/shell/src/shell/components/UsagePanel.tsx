/**
 * The AI models panel, opened from the AI mark and from the title menu: which source and model this artifact uses and
 * which permission allowed it; today's, this month's and all-time calls and tokens, saying which numbers are exact,
 * estimated or not reported; the hour's calls against the limit; the newest calls (never their content); and the
 * person's changes: another source, the source's model and effort (kept on the source at once, as in Settings →
 * Models), Stop allowing (the tier that applies, named), Not this page.
 */

import type { ReactNode } from 'react';
import { useEffect, useState } from 'react';
import { Ban, Info, LoaderCircle, Sparkles } from 'lucide-react';
import { Button, Dialog, SelectInput, cn } from '@openartifactsai/ui';
import type { SampleUsageTotals } from '@openartifactsai/protocol';
import { errorText } from '../../lib/api.ts';
import { harnessChoiceSummary } from '../../lib/model-picker.ts';
import { models as modelRoutes } from '../../lib/models-backend.ts';
import { choiceRequest, choiceSourceName, choiceStart, sourceChoiceOf, type ChoiceDraft } from '../../lib/source-choice.ts';
import { locale, t } from '../../lib/i18n.ts';
import {
  NO_USAGE,
  TIER_LABELS,
  accuracyNotes,
  accuracyOf,
  changeSourceOf,
  durationText,
  exactNumber,
  hourText,
  isSubscription,
  notThisPageOf,
  recordTimeText,
  recordTokensText,
  sourceLabelOf,
  sourceOptions,
  harnessDetailOf,
  harnessOf,
  stopAllowingOf,
  tierOf,
  tokenCell,
  typeNameOf,
} from '../../lib/usage.ts';
import { useDialogFocus } from '../page-inert.ts';
import { useBoot, useShell } from '../store.ts';
import { changeGrant, loadUsagePanel } from '../usage-actions.ts';
import { panelWords } from '../mcp-connectors.ts';
import { ConnectorsSection, useHasConnectors } from './ConnectorsSection.tsx';
import { SourceModelChoice } from './SourceModelChoice.tsx';

/** A label and its value, one line of the panel's head. */
function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex min-w-0 items-baseline gap-3 py-1">
      <dt className="w-24 shrink-0 text-xs text-fg-muted">{label}</dt>
      <dd className="m-0 min-w-0 flex-1 break-words text-[13px]">{children}</dd>
    </div>
  );
}

function SectionTitle({ children }: { children: ReactNode }) {
  return <h3 className="mb-1.5 mt-4 text-xs font-semibold text-fg-muted">{children}</h3>;
}

const PERIODS = [
  ['today', 'usagePeriodToday'],
  ['month', 'usagePeriodMonth'],
  ['total', 'usagePeriodTotal'],
] as const;

export function UsagePanel() {
  const boot = useBoot();
  const open = useShell((state) => state.usagePanelOpen);
  const summary = useShell((state) => state.usage);
  const grants = useShell((state) => state.usageGrants);
  const models = useShell((state) => state.usageModels);
  const live = useShell((state) => state.sampleUsed[boot.id]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState('');
  // A model or effort being saved, shown until the sources are read again.
  const [pending, setPending] = useState<{ provider: string; draft: ChoiceDraft } | null>(null);
  useDialogFocus(open);

  useEffect(() => {
    if (!open) return;
    let stale = false;
    setLoading(true);
    setSaid('');
    void loadUsagePanel().then((problem) => {
      if (stale) return;
      setLoading(false);
      setError(problem);
    });
    return () => {
      stale = true;
    };
  }, [open]);

  const type = typeNameOf(boot.typeTitle, boot.type);
  const hasConnectors = useHasConnectors(boot.id, boot.connectors);
  const tier = tierOf(grants?.effective?.artifactId === boot.id ? grants.effective : null);
  // A refused call reached no source: the newest one that did names it.
  const provider = tier.kind === 'granted' ? tier.provider : (summary?.recent.find((r) => r.provider)?.provider ?? live?.provider ?? null);
  const source = sourceLabelOf(provider, models) || live?.source || '';
  const model = summary?.recent.find((r) => r.model)?.model ?? '';
  const stop = stopAllowingOf(tier, { artifactId: boot.id, typeId: boot.type });
  const listed = sourceOptions(models, t);
  const appDetail = harnessDetailOf(harnessOf(provider, models), t);
  const appChoice = harnessOf(provider, models)?.cli;
  // The model and effort of the source this page is allowed to use, when they can be chosen.
  const inUse = tier.kind === 'granted' ? sourceChoiceOf(tier.provider, models) : null;
  const inUseDraft = inUse ? (pending?.provider === inUse.provider ? pending.draft : choiceStart(inUse)) : null;
  // The source in use stays listed even when it cannot answer now (its app is not running), so the field names it.
  const options = tier.kind === 'granted' && !listed.some((o) => o.value === tier.provider) ? [{ value: tier.provider, label: source || tier.provider }, ...listed] : listed;
  // Refused calls count in no total, but are listed: the person sees that the page kept trying.
  const used = (summary?.total.calls ?? 0) > 0 || !!summary?.recent.length || !!live;
  // The live event's numbers are newer than a summary read before the call ended.
  const today: SampleUsageTotals = live?.today && (!summary || live.today.calls >= summary.today.calls) ? live.today : (summary?.today ?? NO_USAGE);
  const periods: Record<'today' | 'month' | 'total', SampleUsageTotals> = { today, month: summary?.month ?? NO_USAGE, total: summary?.total ?? NO_USAGE };

  const act = async (run: () => Promise<string>, done?: string): Promise<void> => {
    if (busy) return;
    setBusy(true);
    setSaid('');
    const problem = await run();
    setBusy(false);
    setError(problem);
    if (!problem && done) setSaid(done);
  };

  // The same notes for every period are said once; otherwise each period says its own.
  const perPeriod = PERIODS.map(([period, label]) => ({ label, notes: accuracyNotes(periods[period], t, (ref) => sourceLabelOf(ref, models)) }));
  const same = perPeriod.every((p) => p.notes.join('\n') === perPeriod[0]!.notes.join('\n'));
  const notes = same ? perPeriod[0]!.notes : perPeriod.flatMap((p) => p.notes.map((note) => `${t(p.label)}: ${note}`));

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => useShell.getState().setUsagePanelOpen(next)}
      // Taller than the window: the numbers scroll inside, the title and the buttons stay in view.
      className="flex max-h-[calc(100dvh-2rem)] w-[min(40rem,calc(100vw-2rem))] flex-col"
      title={
        <span className="flex items-center gap-2">
          <Sparkles className="size-4 text-accent" />
          {t(panelWords(hasConnectors).title)}
          {loading ? <LoaderCircle className="size-3.5 animate-spin text-fg-muted motion-reduce:animate-none" /> : null}
        </span>
      }
      description={t('aiModelsSub')}
      footer={
        <>
          {/* Settings → Models on a local daemon's home page (the library page), the Models tab on a cloud host's. */}
          <Button size="lg" onClick={() => (location.href = '/#models')}>
            {t('usageModelSettings')}
          </Button>
          <Button size="lg" variant="primary" onClick={() => useShell.getState().setUsagePanelOpen(false)}>
            {t('close')}
          </Button>
        </>
      }
    >
      <div data-shell-usage-panel="" className="-m-1 min-h-0 flex-1 overflow-y-auto p-1 text-[13px]">
        <dl className="m-0">
          <Fact label={t('usageSource')}>
            {source || <span className="text-fg-muted">{t('usageNoSource')}</span>}
            {appDetail.length ? <span data-usage-source-app="" className="ml-1.5 text-xs text-fg-muted">· {appDetail.join(' · ')}</span> : null}
            {appChoice?.applies ? (
              <span data-usage-choice="" className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-xs text-fg-muted">
                <span>{harnessChoiceSummary(appChoice, t)}</span>
              </span>
            ) : null}
          </Fact>
          {model ? <Fact label={t('usageModel')}>{model}</Fact> : null}
          <Fact label={t('usageAllowedBy')}>
            <span data-usage-tier={tier.kind === 'granted' ? tier.scope : tier.kind} className={cn(tier.kind === 'denied' && 'text-danger')}>
              {tier.kind === 'granted' ? t(TIER_LABELS[tier.scope], { type }) : tier.kind === 'denied' ? t('usageTierDenied') : t('usageTierNone')}
            </span>
          </Fact>
        </dl>
        {isSubscription(provider) ? (
          <p className="mb-0 mt-2 flex items-start gap-1.5 text-xs text-fg-muted">
            <Info className="mt-px size-3.5 shrink-0" />
            <span>{t('usageSubscription', { app: source })}</span>
          </p>
        ) : null}

        <SectionTitle>{t('usageUsage')}</SectionTitle>
        {used ? (
          <>
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left text-[13px] tabular-nums">
                <thead>
                  <tr className="text-xs text-fg-muted">
                    <th className="py-1 pr-3 font-medium" />
                    <th className="py-1 pr-3 text-right font-medium">{t('usageCalls')}</th>
                    <th className="py-1 pr-3 text-right font-medium">{t('usageInput')}</th>
                    <th className="py-1 text-right font-medium">{t('usageOutput')}</th>
                  </tr>
                </thead>
                <tbody>
                  {PERIODS.map(([period, label]) => (
                    <tr key={period} data-usage-period={period} data-usage-accuracy={accuracyOf(periods[period])} className="border-t border-line">
                      <th className="py-1.5 pr-3 font-normal text-fg-muted">{t(label)}</th>
                      <td className="py-1.5 pr-3 text-right">{exactNumber(periods[period].calls, locale)}</td>
                      <td className="py-1.5 pr-3 text-right">{tokenCell(periods[period], 'input', locale)}</td>
                      <td className="py-1.5 text-right">{tokenCell(periods[period], 'output', locale)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div data-usage-accuracy-notes="" className="mt-1.5 space-y-0.5 text-xs text-fg-muted">
              {notes.length ? notes.map((note) => <p key={note} className="m-0">{note}</p>) : <p className="m-0">{t('usageAllExact')}</p>}
            </div>
            {summary ? <p data-usage-hour="" className="mb-0 mt-2 text-xs font-medium">{hourText(summary.hour, t)}</p> : null}

            {summary?.recent.length ? (
              <>
                <SectionTitle>{t('usageRecent')}</SectionTitle>
                <div className="max-h-64 overflow-auto rounded-lg border border-line">
                  <table className="w-full border-collapse text-left text-xs tabular-nums">
                    <thead className="sticky top-0 bg-surface">
                      <tr className="text-fg-muted">
                        <th className="px-2 py-1.5 font-medium">{t('usageColTime')}</th>
                        <th className="px-2 py-1.5 font-medium max-sm:hidden">{t('usageModel')}</th>
                        <th className="px-2 py-1.5 font-medium">{t('usageColTokens')}</th>
                        <th className="px-2 py-1.5 text-right font-medium">{t('usageColDuration')}</th>
                        <th className="px-2 py-1.5 font-medium">{t('usageColResult')}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {summary.recent.map((record, i) => (
                        <tr key={`${record.at}-${i}`} data-usage-record={record.code} className="border-t border-line">
                          <td className="whitespace-nowrap px-2 py-1">{recordTimeText(record.at, Date.now(), locale)}</td>
                          <td className="max-w-40 truncate px-2 py-1 max-sm:hidden" title={record.model}>{record.model || '—'}</td>
                          <td className="whitespace-nowrap px-2 py-1">{recordTokensText(record, t, locale)}</td>
                          <td className="whitespace-nowrap px-2 py-1 text-right">{durationText(record.ms)}</td>
                          <td className={cn('whitespace-nowrap px-2 py-1 font-mono text-[11px]', record.code === 'ok' ? 'text-success' : 'text-danger')}>{record.code === 'not_granted' ? t('usageNotAllowed') : record.code}{(record.count ?? 1) > 1 ? <span data-usage-count={record.count}>{` ×${record.count}`}</span> : null}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <p className="mb-0 mt-1 text-xs text-fg-subtle">{t('usageRecentNote')}</p>
              </>
            ) : null}
          </>
        ) : (
          <p data-usage-empty="" className="m-0 text-fg-muted">{t('usageNever')}</p>
        )}

        <ConnectorsSection artifactId={boot.id} open={open} />

        {tier.kind === 'granted' && options.length ? (
          <>
            <SectionTitle>{t('usageChangeSource')}</SectionTitle>
            <SelectInput
              aria-label={t('usageChangeSource')}
              value={tier.provider}
              options={options}
              className="w-full max-w-80"
              onChange={(next) => {
                if (next === tier.provider) return;
                void act(() => changeGrant(changeSourceOf(boot.id, next)), t('usageSourceChanged', { source: sourceLabelOf(next, models) }));
              }}
            />
            <p className="mb-0 mt-1 text-xs text-fg-muted">{t('usageChangeSourceHint')}</p>
          </>
        ) : null}

        {inUse && inUseDraft ? (
          <>
            <SectionTitle>{t('usageModelEffort')}</SectionTitle>
            <SourceModelChoice
              key={inUse.provider}
              choice={inUse}
              draft={inUseDraft}
              note={t('usageChoiceNote', { source: choiceSourceName(inUse) })}
              disabled={busy}
              className="max-w-[32rem]"
              onChange={(next) => {
                const request = choiceRequest(inUse, next);
                if (!request || busy) return;
                setPending({ provider: inUse.provider, draft: next });
                void act(async () => {
                  try {
                    await modelRoutes.modelsSet(request);
                  } catch (failure) {
                    setPending(null);
                    return t('usageCouldNotChange', { error: errorText(failure) });
                  }
                  const problem = await loadUsagePanel();
                  setPending(null);
                  return problem;
                }, t('usageChoiceSaved', { source: choiceSourceName(inUse) }));
              }}
            />
          </>
        ) : null}

        <div className="mt-4 flex flex-col gap-2 border-t border-line pt-3">
          {stop ? (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <Button disabled={busy} data-usage-stop={stop.request.scope} onClick={() => void act(() => changeGrant(stop.request))}>
                {t(stop.label, { type })}
              </Button>
              <span className="min-w-0 flex-1 text-xs text-fg-muted">{t(stop.hint, { type })}</span>
            </div>
          ) : null}
          {tier.kind === 'denied' ? (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <Button disabled={busy} data-usage-allow-asking="" onClick={() => void act(() => changeGrant({ scope: 'artifact', artifactId: boot.id }))}>
                {t('usageAllowAsking')}
              </Button>
            </div>
          ) : (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <Button disabled={busy} data-usage-deny="" icon={<Ban className="size-3.5" />} tone="danger" onClick={() => void act(() => changeGrant(notThisPageOf(boot.id)))}>
                {t('usageNotThisPage')}
              </Button>
              <span className="min-w-0 flex-1 text-xs text-fg-muted">{t('usageNotThisPageHint')}</span>
            </div>
          )}
        </div>
        {said ? <p role="status" className="mb-0 mt-3 text-xs text-success">{said}</p> : null}
        {error ? <p role="alert" className="mb-0 mt-3 text-xs text-danger">{error}</p> : null}
      </div>
    </Dialog>
  );
}
