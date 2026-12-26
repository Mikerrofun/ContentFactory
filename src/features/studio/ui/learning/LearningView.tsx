"use client";
// Вкладка «Самообучение» User Studio (Этап 1): макет правил, предложений по правке
// промптов и журнала эпизодов на статических мок-данных. Кнопки решений меняют
// только локальное состояние (демо) — движок самообучения появится на Этапе 5.
import { useState } from "react";
import { Check, Lightbulb, ScrollText, Undo2, X } from "lucide-react";
import { cn } from "@/shared/lib/utils";
import { learningMock } from "../../mocks/learning.mock";
import type { MockPromptProposal, MockRule, PromptDiffLine, RuleStatus } from "../../model/learning.types";
import { DemoBadge } from "../common/DemoBadge";
import { SectionTitle, StudioCard, StudioCardHeader } from "../common/StudioCard";
import { StudioPageHeader } from "../common/StudioPageHeader";

const RULE_COLUMNS: { status: RuleStatus; title: string; hint: string; tone: string }[] = [
  {
    status: "active",
    title: "Активные правила",
    hint: "Включены в генерацию и валидацию",
    tone: "bg-success-soft text-success ring-success/25",
  },
  {
    status: "candidate",
    title: "Кандидаты",
    hint: "support ≥ 3 и conflict = 0",
    tone: "bg-info-soft text-info ring-info/25",
  },
  {
    status: "veto",
    title: "Вето / откат",
    hint: "Конфликтуют с реальными правками",
    tone: "bg-error-soft text-error ring-error/25",
  },
];

function RuleCard({ rule }: { rule: MockRule }) {
  return (
    <li className="rounded-xl border border-line bg-surface px-3 py-3 shadow-[var(--shadow-card)]">
      <div className="flex items-start justify-between gap-2">
        <h4 className="text-[13px] font-medium leading-snug text-ink">{rule.title}</h4>
        <span className="shrink-0 rounded-md bg-surface-2 px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase text-ink-2">
          {rule.zone}
        </span>
      </div>
      <p className="mt-1.5 text-[11px] leading-relaxed text-ink-3">{rule.example}</p>
      {rule.vetoReason ? (
        <p className="mt-2 rounded-md bg-error-soft/60 px-2 py-1.5 text-[11px] leading-snug text-error">
          {rule.vetoReason}
        </p>
      ) : null}
      <dl className="mt-2.5 flex items-center gap-4 text-[11px] text-ink-3 tabular-nums">
        <div className="flex items-center gap-1">
          <dt>support</dt>
          <dd className="font-semibold text-ink">{rule.support}</dd>
        </div>
        <div className="flex items-center gap-1">
          <dt>conflict</dt>
          <dd className={cn("font-semibold", rule.conflict > 0 ? "text-error" : "text-ink")}>{rule.conflict}</dd>
        </div>
        <div className="ml-auto">{rule.updatedAt}</div>
      </dl>
    </li>
  );
}

function DiffLine({ line }: { line: PromptDiffLine }) {
  const prefix = line.kind === "add" ? "+" : line.kind === "remove" ? "−" : " ";
  const tone =
    line.kind === "add"
      ? "bg-success-soft/70 text-success"
      : line.kind === "remove"
        ? "bg-error-soft/60 text-error"
        : "text-ink-3";
  return (
    <li className={cn("rounded px-2 py-0.5 font-mono text-[11px] leading-relaxed", tone)}>
      <span aria-hidden="true" className="mr-2 select-none opacity-70">
        {prefix}
      </span>
      {line.text}
    </li>
  );
}

function ProposalCard({
  proposal,
  decision,
  onDecision,
  onUndo,
}: {
  proposal: MockPromptProposal;
  decision: "approved" | "dismissed" | undefined;
  onDecision: (id: string, decision: "approved" | "dismissed") => void;
  onUndo: (id: string) => void;
}) {
  return (
    <article className="rounded-2xl border border-line bg-surface p-4 shadow-[var(--shadow-card)]">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="rounded-md bg-plum-soft px-2 py-0.5 font-mono text-[11px] font-semibold text-plum">
              {proposal.prompt}
            </span>
            <span className="text-[11px] text-ink-3">поддержка {proposal.support} правок</span>
          </div>
          <p className="mt-1.5 text-xs leading-relaxed text-ink-2">{proposal.author}</p>
        </div>
        <span className="rounded-md bg-surface-2 px-2 py-0.5 text-[11px] font-medium text-ink-2">
          {proposal.expectedEffect}
        </span>
      </div>

      <ul className="mt-3 space-y-0.5 rounded-xl border border-line bg-background/60 p-2">
        {proposal.diff.map((line, index) => (
          <DiffLine key={`${proposal.id}-${index}`} line={line} />
        ))}
      </ul>

      <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
        {decision ? (
          <p
            className={cn(
              "inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-[11px] font-semibold",
              decision === "approved" ? "bg-success-soft text-success" : "bg-surface-2 text-ink-2",
            )}
          >
            {decision === "approved" ? "Утверждено (демо)" : "Отклонено (демо)"}
          </p>
        ) : (
          <p className="text-[11px] text-ink-3">Решение применится к следующей ревизии промпта</p>
        )}

        <div className="flex items-center gap-2">
          {decision ? (
            <button
              type="button"
              onClick={() => onUndo(proposal.id)}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-line bg-surface px-2.5 text-xs font-medium text-ink-2 transition-colors hover:border-line-strong hover:text-ink"
            >
              <Undo2 size={13} strokeWidth={2} aria-hidden="true" />
              Вернуть
            </button>
          ) : (
            <>
              <button
                type="button"
                onClick={() => onDecision(proposal.id, "dismissed")}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-line bg-surface px-2.5 text-xs font-medium text-ink-2 transition-colors hover:border-error/40 hover:text-error"
              >
                <X size={13} strokeWidth={2.2} aria-hidden="true" />
                Отклонить
              </button>
              <button
                type="button"
                onClick={() => onDecision(proposal.id, "approved")}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-primary px-2.5 text-xs font-semibold text-on-primary shadow-sm transition-colors hover:bg-primary-strong"
              >
                <Check size={13} strokeWidth={2.2} aria-hidden="true" />
                Согласовать
              </button>
            </>
          )}
        </div>
      </div>
    </article>
  );
}

export function LearningView() {
  const { rules, proposals, revisions, episodes } = learningMock;
  const [decisions, setDecisions] = useState<Record<string, "approved" | "dismissed">>({});

  return (
    <div className="space-y-8">
      <StudioPageHeader
        eyebrow={
          <>
            <span>User Studio</span>
            <span aria-hidden="true" className="text-ink-3/60">
              ·
            </span>
            <DemoBadge />
          </>
        }
        title="Самообучение"
        description="Правила из повторяющихся правок, предложения по правке промптов с диффом и откатом, журнал эпизодов."
      />

      <section>
        <SectionTitle
          title="Правила"
          subtitle="Кандидаты собираются из зональных правок копирайтера; активные — влияют на генерацию."
        />
        <div className="grid gap-3 lg:grid-cols-3">
          {RULE_COLUMNS.map((column) => {
            const items = rules.filter((rule) => rule.status === column.status);
            return (
              <StudioCard key={column.status} className="flex flex-col">
                <StudioCardHeader
                  title={column.title}
                  subtitle={column.hint}
                  right={
                    <span
                      className={cn(
                        "inline-flex min-w-6 items-center justify-center rounded-md px-1.5 py-0.5 text-[11px] font-semibold ring-1 ring-inset tabular-nums",
                        column.tone,
                      )}
                    >
                      {items.length}
                    </span>
                  }
                />
                <ul className="flex-1 space-y-2 p-3">
                  {items.map((rule) => (
                    <RuleCard key={rule.id} rule={rule} />
                  ))}
                </ul>
              </StudioCard>
            );
          })}
        </div>
      </section>

      <section>
        <SectionTitle
          title="Предложения по правке промптов"
          subtitle="Дистиллированные паттерны правок, которые предлагают изменить текст промпта."
          meta={
            <span className="inline-flex items-center gap-1.5">
              <Lightbulb size={13} strokeWidth={2} aria-hidden="true" />
              {proposals.length} предложения
            </span>
          }
        />
        <div className="grid gap-3 lg:grid-cols-2">
          {proposals.map((proposal) => (
            <ProposalCard
              key={proposal.id}
              proposal={proposal}
              decision={decisions[proposal.id]}
              onDecision={(id, decision) => setDecisions((prev) => ({ ...prev, [id]: decision }))}
              onUndo={(id) =>
                setDecisions((prev) => {
                  const next = { ...prev };
                  delete next[id];
                  return next;
                })
              }
            />
          ))}
        </div>
      </section>

      <section className="grid gap-3 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.25fr)]">
        <div>
          <SectionTitle title="История версий промптов" subtitle="Утверждённые ревизии и откаты" />
          <StudioCard>
            <ul className="divide-y divide-line">
              {revisions.map((revision) => (
                <li key={revision.id} className="px-4 py-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="min-w-0 truncate font-mono text-[11px] font-semibold text-ink">
                      {revision.prompt} <span className="text-ink-3">{revision.version}</span>
                    </span>
                    <span
                      className={cn(
                        "shrink-0 rounded-md px-1.5 py-0.5 text-[10px] font-semibold",
                        revision.status === "approved"
                          ? "bg-success-soft text-success"
                          : "bg-error-soft text-error",
                      )}
                    >
                      {revision.status === "approved" ? "утверждено" : "откат"}
                    </span>
                  </div>
                  <p className="mt-1 text-[11px] leading-relaxed text-ink-3">
                    {revision.date} · {revision.note}
                  </p>
                </li>
              ))}
            </ul>
          </StudioCard>
        </div>

        <div>
          <SectionTitle
            title="Журнал эпизодов"
            subtitle="Выбор варианта и объём правок человека по каждому посту"
            meta={
              <span className="inline-flex items-center gap-1.5">
                <ScrollText size={13} strokeWidth={2} aria-hidden="true" />
                {episodes.length} записей
              </span>
            }
          />
          <StudioCard>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[460px] text-left text-xs">
                <thead>
                  <tr className="border-b border-line text-[10px] uppercase tracking-[0.12em] text-ink-3">
                    <th scope="col" className="px-4 py-2.5 font-semibold">
                      Дата
                    </th>
                    <th scope="col" className="px-3 py-2.5 font-semibold">
                      Пост
                    </th>
                    <th scope="col" className="px-3 py-2.5 text-right font-semibold">
                      Место
                    </th>
                    <th scope="col" className="px-3 py-2.5 text-right font-semibold">
                      Правок
                    </th>
                    <th scope="col" className="px-4 py-2.5 font-semibold">
                      Зоны
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {episodes.map((episode) => (
                    <tr key={episode.id}>
                      <td className="whitespace-nowrap px-4 py-2.5 text-ink-3 tabular-nums">{episode.date}</td>
                      <th scope="row" className="px-3 py-2.5 font-medium text-ink">
                        <span className="line-clamp-1 max-w-[220px]">{episode.post}</span>
                      </th>
                      <td className="px-3 py-2.5 text-right">
                        <span
                          className={cn(
                            "inline-flex h-5 w-5 items-center justify-center rounded-full text-[10px] font-semibold tabular-nums",
                            episode.rank === 1
                              ? "bg-primary text-on-primary"
                              : "bg-surface-2 text-ink-2 ring-1 ring-inset ring-line-strong",
                          )}
                        >
                          {episode.rank}
                        </span>
                      </td>
                      <td className="px-3 py-2.5 text-right font-semibold text-ink tabular-nums">
                        {episode.editPct}%
                      </td>
                      <td className="px-4 py-2.5">
                        <span className="flex flex-wrap gap-1">
                          {episode.zones.map((zone) => (
                            <span
                              key={zone}
                              className="rounded bg-surface-2 px-1.5 py-0.5 font-mono text-[10px] text-ink-2"
                            >
                              {zone}
                            </span>
                          ))}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </StudioCard>
        </div>
      </section>
    </div>
  );
}
