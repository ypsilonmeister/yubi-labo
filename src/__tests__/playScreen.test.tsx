// @vitest-environment jsdom

import 'fake-indexeddb/auto';
import { act, type ComponentProps } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { PlayScreen } from '../app/screens/PlayScreen';
import { buildQuestion } from '../core/engine/questions';
import { SessionEngine } from '../core/engine/SessionEngine';
import { GameRegistry } from '../core/registry';
import { DEFAULT_LEARNING, DEFAULT_SETTINGS } from '../core/settings';
import { Store } from '../core/storage/db';
import { isoWithOffset } from '../core/time';
import { registerModes } from '../modes';

it('C の補数課題をタップで解くと、試行完了と図鑑登録を1回ずつ保存する', async () => {
  registerModes();
  const store = await Store.open();
  expect(store.saveError).toBeNull();
  const settings = { ...DEFAULT_SETTINGS, soundEnabled: false, reducedMotion: true };
  const learning = { ...DEFAULT_LEARNING, craftBookEnabled: true };
  const mode = 'mode_c_tenframe';
  const task = 'complement_10';
  const stage = 'construct';
  const question = buildQuestion(task, [3], mode, stage, settings, learning);
  const onCraft = vi.fn<ComponentProps<typeof PlayScreen>['onCraft']>((value, parts, modeId) => {
    store.addCraft({ value, parts, modeId, firstMadeAt: isoWithOffset() });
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
    expect(host.querySelector('.after')).toBeNull();
    expect(onCraft).not.toHaveBeenCalled();
    const done = vi.fn(engine.onTrialDone!);
    engine.onTrialDone = done;

    const answer = host.querySelector<HTMLButtonElement>('button[aria-label="ここまで（7こ）"]');
    expect(answer).not.toBeNull();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(250);
      answer!.click();
      await vi.runAllTimersAsync();
    });
    expect(host.querySelector('.after')?.textContent).toContain('つぎへ');
    expect(done).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      modeId: mode,
      question,
      result: expect.objectContaining({ outcome: 'completed', correctWithoutHint: true }),
    }));
    expect(onCraft).toHaveBeenCalledExactlyOnceWith(10, [3, 7], mode, undefined);

    await store.flush();
    const reopened = await Store.open();
    expect(reopened.saveError).toBeNull();
    expect(reopened.data.sessions).toHaveLength(1);
    const trials = reopened.data.sessions[0].trials;
    expect(trials).toEqual([done.mock.calls[0][0]]);
    expect(trials[0].events.filter((event) => event.type === 'completed')).toHaveLength(1);
    expect(reopened.data.craftBook).toEqual([
      { value: 10, parts: [3, 7], modeId: mode, firstMadeAt: isoWithOffset() },
    ]);
  } finally {
    await act(async () => root.unmount());
    engine.dispose();
    await store.flush();
    host.remove();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  }
});
