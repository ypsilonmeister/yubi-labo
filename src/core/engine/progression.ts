// 実装拡張（v2.2）: おまかせ進行と適応型スキップ。
// モードごとに「課題 × 段階」のステップを順に並べ、同じステップを
// ヒントなし・間違いなしで2回続けて解けたら、そのステップは済んだものとして次へ進む。
// 反応時間は使わない（CLAUDE.md: 反応時間は補助指標で、判断に使わない）。
// できなかったときに前のステップへ戻すことはしない。

import type { LearningStage, ModeId, TaskCategory, Trial } from '../types';
import { exploredToEnd, isFirstTry } from '../score';

export interface Step {
  task: TaskCategory;
  stage: Exclude<LearningStage, 'explore' | 'transfer' | 'revisit'>;
}

export interface ModeShape {
  id: ModeId;
  supportedTasks: TaskCategory[];
  stagesFor(task: TaskCategory): LearningStage[];
}

/** 本人が操作する段階の並び。観察（みる）は一度見れば済む */
const ORDER: Step['stage'][] = ['observe', 'predict', 'construct'];

export function stepsOf(mode: ModeShape): Step[] {
  const out: Step[] = [];
  for (const task of mode.supportedTasks) {
    const st = mode.stagesFor(task);
    for (const stage of ORDER) if (st.includes(stage)) out.push({ task, stage });
  }
  return out;
}

/** 試行がどのステップのものか（後日再確認は本課題、表現横断は数えない） */
export function stepOfTrial(t: Trial): Step | null {
  const s = t.question.learningStage;
  if (s === 'explore' || s === 'transfer') return null;
  return { task: t.question.taskType, stage: s === 'revisit' ? 'construct' : s };
}

export const stepKey = (step: Step) => `${step.task}/${step.stage}`;

export class Mastery {
  private readonly states = new Map<string, 'oneSuccess' | 'mastered'>();

  has(step: Step): boolean {
    return this.states.get(stepKey(step)) === 'mastered';
  }

  record(step: Step, trial: Trial): void {
    if (!trial.result || trial.result.outcome === 'abandoned') return;
    const key = stepKey(step);
    const previous = this.states.get(key);
    if (previous === 'mastered') return;
    if (step.stage === 'observe') {
      if (exploredToEnd(trial)) this.states.set(key, 'mastered');
    } else if (isFirstTry(trial)) {
      this.states.set(key, previous === 'oneSuccess' ? 'mastered' : 'oneSuccess');
    } else {
      this.states.delete(key);
    }
  }

  /** 全部済んでいたら、最後のステップをくり返す */
  current(steps: Step[]): Step | undefined {
    return steps.find((step) => !this.has(step)) ?? steps[steps.length - 1];
  }
}

/** そのステップが済んでいるか（trials は古い順） */
export function stepMastered(step: Step, trials: Trial[]): boolean {
  const mastery = new Mastery();
  for (const trial of trials) {
    const actual = stepOfTrial(trial);
    if (!actual || actual.task !== step.task || actual.stage !== step.stage) continue;
    mastery.record(actual, trial);
    if (mastery.has(step)) return true;
  }
  return false;
}

/** いま出すステップ（trials は古い順） */
export function currentStep(mode: ModeShape, trials: Trial[]): Step {
  const mastery = new Mastery();
  for (const trial of trials) {
    if (trial.modeId !== mode.id) continue;
    const step = stepOfTrial(trial);
    if (step) mastery.record(step, trial);
  }
  return mastery.current(stepsOf(mode))!;
}
