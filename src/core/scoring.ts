// 実装拡張（v2.15・保護者判断と本人の案）: くり返しで点を集めにくくする。記録から毎回計算する純粋関数（点は保存しない）。
//
// ルール1（同じ問題のくり返し）: 同じ日（JST）に、同じモードで、同じ問題（問題ID）を、同じ段階で すでに点をもらって解いていたら、0点（「れんしゅう」）。
//   段階がちがえば別の「初めて解く」として数える: 観察は決定点がなく（§7.3）、予測と本課題は決定点がちがう（§10。本課題と同じ決定点なのは表現横断と後日再確認だけ）。
//   後日再確認（revisit）と表現横断（transfer）は本課題と同じ段階として数える（§10: 本課題と同じ決定点）。
//   表現横断が くり返しに数えないのはモードがちがうためで、同じモードでの transfer→construct（「もういちど」は transfer を construct に変えて同じ問題を出す）は くり返しに数える。別の日の解き直しは くり返しに数えない。
// ルール2（もう できた ところ）: おまかせ進行で済んだ段（2回続けてぴったり）を、今のおまかせ進行の段ではないのに遊んだら、点は 10分の1。
//   本人の案「やさしい ところの 10てんで、ちょうせんの 1てん」。今の挑戦の段（全部済んだあとの最後の段も）と、後日の確認は満点のまま。
// 10分の1 の点を正確に数えるため、中では 10分の1点（tenths）の単位で足す。見せるときは「てん」と、つぎの 1てんまでの小さな点（0〜9）。
// 守ること（v2.2 から変えない）: 点は減らない（0 はあっても引かない）／速さで変えない／連続正解の倍率やコンボを付けない。

import { Mastery, stepKey, stepOfTrial, stepsOf, type ModeShape, type Step } from './engine/progression';
import { trialPoints, trialPointsV1, craftPoints, type ScoreBaseline } from './score';
import { jstDateKey } from './time';
import type { AppData, ModeId, Session, Trial } from './types';

/** v2.15 の付け方に切り替えた記録（profile に1回だけ保存する） */
export interface ScoreRules {
  version: 'v2.15';
  /** 切り替えた時刻。これより前の記録は points にまとめて入っている */
  at: string;
  /** 切り替えたときの合計点（それまでの点・ランクを下げないため） */
  points: number;
}

export type ModeLookup = (id: ModeId) => ModeShape | undefined;

export interface ScoredTrial {
  trial: Trial;
  /** 10分の1点の単位 */
  tenths: number;
  /** ルール1: 同じ日の同じ問題のくり返し（0点） */
  practice: boolean;
  /** ルール2: もう できた ところ（10分の1） */
  easier: boolean;
}

const ms = (iso: string | undefined) => (iso ? new Date(iso).getTime() : 0);
const startOf = (t: Trial, s: Session) => t.startedAt ?? s.startedAt;

/** 記録を古い順に並べる（セッションの開始順 → セッションの中の順） */
export function trialsInOrder(sessions: Session[]): { trial: Trial; session: Session }[] {
  return [...sessions]
    .sort((a, b) => ms(a.startedAt) - ms(b.startedAt))
    .flatMap((s) => [...s.trials].sort((a, b) => a.orderInSession - b.orderInSession).map((trial) => ({ trial, session: s })));
}

/**
 * すべての試行の点を、それまでの記録を見て決める。
 * 済んだ段の判定は progression.stepMastered と同じ（その段の、中断以外の試行で、2回続けてヒントなし・間違いなし。観察は最後まで見たら済み）。
 */
export function scoreAll(sessions: Session[], modes: ModeLookup): ScoredTrial[] {
  const out: ScoredTrial[] = [];
  const earned = new Set<string>(); // 日付|モード|段階|問題ID（段階は revisit・transfer を本課題に正規化）
  const masteryByMode = new Map<ModeId, Mastery>();
  const stepsByMode = new Map<ModeId, Step[] | undefined>();

  for (const { trial: t, session: s } of trialsInOrder(sessions)) {
    if (!t.result) {
      out.push({ trial: t, tenths: 0, practice: false, easier: false });
      continue;
    }
    const base = trialPoints(t);
    const stage = t.question.learningStage;
    const key = `${jstDateKey(startOf(t, s))}|${t.modeId}|${stage === 'revisit' || stage === 'transfer' ? 'construct' : stage}|${t.question.id}`;
    const step = stepOfTrial(t);
    let mastery = masteryByMode.get(t.modeId);
    if (!mastery && step) {
      mastery = new Mastery();
      masteryByMode.set(t.modeId, mastery);
    }
    let tenths = base * 10;
    let practice = false;
    let easier = false;
    if (base > 0 && earned.has(key)) {
      tenths = 0;
      practice = true;
    } else if (base > 0 && step && stage !== 'revisit' && mastery?.has(step)) {
      if (!stepsByMode.has(t.modeId)) {
        const shape = modes(t.modeId);
        stepsByMode.set(t.modeId, shape ? stepsOf(shape) : undefined);
      }
      const steps = stepsByMode.get(t.modeId);
      const current = steps && mastery.current(steps);
      if (steps && (!current || stepKey(current) !== stepKey(step))) {
        tenths = base;
        easier = true;
      }
    }
    if (base > 0) earned.add(key);
    out.push({ trial: t, tenths, practice, easier });

    // この試行の点を決めてから、次の試行に使う習得状態を更新する。
    if (step) mastery?.record(step, t);
  }
  return out;
}

/** 合計（10分の1点の単位）。切り替えの前は rules.points、あとは新しい付け方。図鑑の新しい発見は今までどおり */
export function totalTenths(data: Pick<AppData, 'sessions' | 'craftBook'>, rules: ScoreRules, modes: ModeLookup): number {
  const since = ms(rules.at);
  let sum = rules.points * 10;
  const byId = new Map(data.sessions.flatMap((s) => s.trials.map((t) => [t.trialId, startOf(t, s)] as const)));
  for (const x of scoreAll(data.sessions, modes)) if (ms(byId.get(x.trial.trialId)) >= since) sum += x.tenths;
  return sum + craftPoints(data.craftBook ?? [], since) * 10;
}

/** 見せる形: 「てん」と、つぎの 1てんまでの小さな点（0〜9） */
export const splitTenths = (tenths: number) => ({ points: Math.floor(tenths / 10), dots: tenths % 10 });

export interface RoundTenths {
  roundId: string;
  modeId: ModeId;
  startedAt: string;
  tenths: number;
  points: number;
  count: number;
}

/**
 * ラウンドの点（10分の1点の単位）。v2.15 に切り替えたあとの試行は新しい付け方、
 * それより前は、そのときの付け方（v2.5 の基準点のあとは v2.5、その前は v2.2〜v2.4）で残す。
 */
export function roundsTenths(sessions: Session[], rules: ScoreRules, baseline: ScoreBaseline | null, modes: ModeLookup, countsInRound: (t: Trial) => boolean): RoundTenths[] {
  const since = ms(rules.at);
  const v25 = baseline ? ms(baseline.at) : 0;
  const scored = new Map(scoreAll(sessions, modes).map((x) => [x.trial.trialId, x.tenths] as const));
  const map = new Map<string, RoundTenths>();
  for (const { trial: t, session: s } of trialsInOrder(sessions)) {
    if (!t.roundId) continue;
    let r = map.get(t.roundId);
    if (!r) {
      r = { roundId: t.roundId, modeId: t.modeId, startedAt: startOf(t, s), tenths: 0, points: 0, count: 0 };
      map.set(t.roundId, r);
    }
    if (!countsInRound(t)) continue;
    r.count++;
    const at = ms(startOf(t, s));
    r.tenths += at >= since ? scored.get(t.trialId) ?? 0 : (at >= v25 && baseline ? trialPoints(t) : trialPointsV1(t)) * 10;
    r.points = Math.floor(r.tenths / 10);
  }
  return [...map.values()];
}

/** 自分の記録のランキング（新しい付け方。さいごまでやったラウンドだけ・点の高い順・同点は新しい方が上） */
export function rankingTenths(sessions: Session[], roundLength: number, limit: number, rules: ScoreRules, baseline: ScoreBaseline | null, modes: ModeLookup, countsInRound: (t: Trial) => boolean): RoundTenths[] {
  return roundsTenths(sessions, rules, baseline, modes, countsInRound)
    .filter((r) => r.count >= roundLength)
    .sort((a, b) => b.tenths - a.tenths || ms(b.startedAt) - ms(a.startedAt))
    .slice(0, limit);
}
