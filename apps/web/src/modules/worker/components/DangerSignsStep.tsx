import { AlertOctagon } from 'lucide-react';
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import type { DangerSignAnswer, Pathway } from '@swasthsetu/shared';
import { TRIAGE_RULES } from '../offline/triageConfig';

export function DangerSignsStep({
  activePathways,
  answers,
  onAnswer,
}: {
  activePathways: readonly Pathway[];
  answers: Readonly<Record<string, DangerSignAnswer>>;
  onAnswer: (id: string, answer: DangerSignAnswer) => void;
}) {
  const { t } = useTranslation(['worker', 'triage']);

  const grouped = useMemo(() => {
    const pathwaySet = new Set(activePathways);
    const items = TRIAGE_RULES.danger_signs.filter((ds) =>
      ds.pathways.some((p) => pathwaySet.has(p)),
    );
    const groups: Array<{ pathway: Pathway; items: typeof items }> = [];
    for (const p of activePathways) {
      const matched = items.filter((ds) => ds.pathways[0] === p || ds.pathways.includes(p));
      if (matched.length > 0) {
        groups.push({ pathway: p, items: matched });
      }
    }
    const seen = new Set<string>();
    return groups
      .map((g) => ({
        pathway: g.pathway,
        items: g.items.filter((it) => {
          if (seen.has(it.id)) return false;
          seen.add(it.id);
          return true;
        }),
      }))
      .filter((g) => g.items.length > 0);
  }, [activePathways]);

  return (
    <div className="space-y-4" data-testid="danger-signs-step">
      <p className="text-sm text-ink-soft">{t('worker:danger.instructions')}</p>

      {grouped.map((group) => (
        <section key={group.pathway} className="space-y-2.5">
          <h3 className="text-sm font-bold uppercase tracking-wide text-brand">
            {t(`worker:danger.pathway_${group.pathway}`)}
          </h3>
          <div className="space-y-2">
            {group.items.map((ds) => {
              const current = answers[ds.id];
              return (
                <div
                  key={ds.id}
                  data-testid={`ds-row-${ds.id}`}
                  className="flex flex-col gap-2 rounded-panel border border-line bg-surface p-3 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="flex items-start gap-2.5">
                    <AlertOctagon
                      className={`mt-0.5 h-5 w-5 shrink-0 ${
                        ds.level === 'RED' ? 'text-triage-red' : 'text-triage-yellow'
                      }`}
                      aria-hidden="true"
                    />
                    <span className="text-base font-medium text-ink">
                      {t(`triage:ds.${ds.id}`)}
                    </span>
                  </div>

                  <div
                    role="group"
                    aria-label={t(`triage:ds.${ds.id}`)}
                    className="inline-flex shrink-0 gap-1"
                  >
                    {(['yes', 'no', 'not_sure'] as const).map((ans) => {
                      const selected = current === ans;
                      const activeStyle =
                        ans === 'yes'
                          ? 'border-triage-red bg-triage-red text-white'
                          : ans === 'not_sure'
                            ? 'border-triage-yellow bg-triage-yellow-bg text-triage-yellow'
                            : 'border-triage-green bg-triage-green-bg text-triage-green';
                      return (
                        <button
                          key={ans}
                          type="button"
                          aria-pressed={selected}
                          onClick={() => onAnswer(ds.id, ans)}
                          data-testid={`ds-${ds.id}-${ans}`}
                          className={`min-h-[48px] min-w-[68px] rounded-input border px-3 py-2 text-sm font-semibold ${
                            selected ? activeStyle : 'border-line bg-paper text-ink'
                          }`}
                        >
                          {t(`worker:danger.ans_${ans}`)}
                        </button>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      ))}
    </div>
  );
}
