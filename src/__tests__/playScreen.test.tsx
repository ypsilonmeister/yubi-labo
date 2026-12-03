// @vitest-environment jsdom

import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { act, type ComponentProps } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { PlayScreen } from '../app/screens/PlayScreen';
import { buildQuestion, halvingQuestion } from '../core/engine/questions';
import { SessionEngine } from '../core/engine/SessionEngine';
import { goalOperands, SHAPE_CODE } from '../core/math/shapes';
import { GameRegistry } from '../core/registry';
import { DEFAULT_LEARNING, DEFAULT_SETTINGS } from '../core/settings';
import { Store } from '../core/storage/db';
import type { CraftEntry, Question } from '../core/types';
import { isoWithOffset } from '../core/time';
import { registerModes } from '../modes';
import { px } from '../modes/geoboard/Board';

const settings = { ...DEFAULT_SETTINGS, soundEnabled: false, reducedMotion: true };
const learning = { ...DEFAULT_LEARNING, craftBookEnabled: true };
const stage = 'construct';
const cMode = 'mode_c_tenframe';
const kMode = 'mode_k_shapemake';
const iMode = 'mode_i_halving';

beforeEach(() => {
  registerModes();
  vi.stubGlobal('indexedDB', new IDBFactory());
  localStorage.clear();
});

afterEach(() => {
  localStorage.clear();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it.each<{ name: string; question: Question; taps: string[]; next: string; crafts: Omit<CraftEntry, 'firstMadeAt'>[] }>([
  {
    name: 'C の補数課題',
    question: buildQuestion('complement_10', [3], cMode, stage, settings, learning),
    taps: ['button[aria-label="ここまで（7こ）"]'],
    next: 'つぎへ',
    crafts: [{ value: 10, parts: [3, 7], modeId: cMode }],
  },
  {
    name: 'K の正方形課題',
    question: buildQuestion('shape_square', goalOperands('square', [{ x: 0, y: 0 }, { x: 1, y: 0 }]), kMode, stage, settings, learning),
    taps: [{ x: 1, y: 1 }, { x: 0, y: 1 }, { x: 0, y: 0 }].map((point) => {
      const { x, y } = px(point);
      return `.geo-field circle[cx="${x}"][cy="${y}"][fill="transparent"]`;
    }),
    next: 'つぎへ',
    crafts: [{ value: 4, parts: [SHAPE_CODE.square], modeId: kMode, kind: 'shape' }],
  },
  {
    name: 'I の半分課題',
    question: halvingQuestion(7424, { id: 'smoke', initial: 7424, step: 0 }, iMode, stage, learning),
    taps: ['button[aria-label="3712"]'],
    next: 'もう はんぶん',
    // 半分チャレンジの正解は試行履歴に保存され、図鑑登録は発生しない。
    crafts: [],
  },
])('$name をタップで解き、試行と図鑑の保存結果を確認する', async ({ question, taps, next, crafts }) => {
  const store = await Store.open();
  expect(store.saveError).toBeNull();
  const { representation: mode, taskType: task } = question;
  const onCraft = vi.fn<ComponentProps<typeof PlayScreen>['onCraft']>((value, parts, modeId, kind) => {
    store.addCraft({ value, parts, modeId, firstMadeAt: isoWithOffset(), ...(kind ? { kind } : {}) });
  });

  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.useFakeTimers({ toFake: ['Date', 'performance', 'setTimeout', 'clearTimeout'] });
  vi.setSystemTime(new Date('2026-11-19T01:00:00Z'));
  const engine = new SessionEngine(store, () => settings, () => learning);
  const host = document.body.appendChild(document.createElement('div'));
  const root = createRoot(host);
  try {
    await act(async () => {
      root.render(
        <PlayScreen
          spec={{ mode, task, stage, question }}
          engine={engine}
          settings={settings}
          learning={learning}
          pickContext={() => ({ recentIds: [], priorDayIds: new Set() })}
          sessions={() => store.data.sessions}
          totalPoints={() => 0}
          rules={null}
          modes={(id) => GameRegistry.get(id)}
          rankingOf={() => []}
          onNewRound={() => {}}
          onCraft={onCraft}
          onExit={() => {}}
          onTransfer={() => {}}
        />,
      );
    });
    const done = vi.fn(engine.onTrialDone!);
    engine.onTrialDone = done;

    await act(async () => vi.advanceTimersByTimeAsync(250));
    for (const selector of taps) {
      expect(host.querySelector('.after')).toBeNull();
      expect(done).not.toHaveBeenCalled();
      expect(onCraft).not.toHaveBeenCalled();
      const target = host.querySelector(selector);
      expect(target, selector).not.toBeNull();
      await act(async () => {
        target!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        await vi.runAllTimersAsync();
      });
    }
    expect(host.querySelector('.after')?.textContent).toContain(next);
    expect(done).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      modeId: mode,
      question,
      result: expect.objectContaining({ outcome: 'completed', correctWithoutHint: true }),
    }));
    expect(onCraft.mock.calls).toEqual(crafts.map(({ value, parts, modeId, kind }) => [value, parts, modeId, kind]));

    await store.flush();
    const reopened = await Store.open();
    expect(reopened.saveError).toBeNull();
    expect(reopened.data.sessions).toHaveLength(1);
    const trials = reopened.data.sessions[0].trials;
    expect(trials).toEqual([done.mock.calls[0][0]]);
    expect(trials[0].events.filter((event) => event.type === 'completed')).toHaveLength(1);
    expect(reopened.data.craftBook).toEqual(crafts.map((craft) => ({ ...craft, firstMadeAt: isoWithOffset() })));
  } finally {
    await act(async () => root.unmount());
    engine.dispose();
    await store.flush();
    host.remove();
  }
});
