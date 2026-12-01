// @vitest-environment jsdom

import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { Store } from '../core/storage/db';
import type { CraftEntry, Session } from '../core/types';

beforeEach(() => {
  vi.stubGlobal('indexedDB', new IDBFactory());
  localStorage.clear();
});

afterEach(() => {
  localStorage.clear();
  vi.unstubAllGlobals();
});

const startedAt = '2026-11-19T10:00:00+09:00';

it('flush したセッション、設定、図鑑を IndexedDB から再読込する', async () => {
  const store = await Store.open();
  expect(store.saveError).toBeNull();
  const session: Session = { sessionId: 's1', startedAt, timeOfDay: 'morning', trials: [] };
  const profile = {
    ...store.data.profile,
    playerLabel: '保存テスト',
    settings: { ...store.data.profile.settings, reducedMotion: true },
  };
  const craft: CraftEntry = { value: 10, parts: [3, 7], modeId: 'mode_c_tenframe', firstMadeAt: startedAt };

  store.saveSession(session);
  expect(store.addCraft(craft)).toBe(true);
  await store.saveProfile(profile);
  await store.flush();
  expect(store.saveError).toBeNull();

  const reopened = await Store.open();
  expect(reopened.saveError).toBeNull();
  expect(reopened.data.sessions).toEqual([session]);
  expect(reopened.data.profile).toEqual(profile);
  expect(reopened.data.craftBook).toEqual([craft]);
});

it('起動時に v1 を移行し、同じ入力を残して再オープンしても重複しない', async () => {
  const key = 'math_craft_app_data_v1';
  const legacy = JSON.stringify({
    logs: [{
      id: 'a',
      timestamp: startedAt,
      modeId: 'mode_c_slime_rpg',
      taskCategory: 'complement_10',
      numbers: [3],
      targetAnswer: 7,
      isCorrect: true,
    }],
  });
  localStorage.setItem(key, legacy);

  const migrated = await Store.open();
  expect(migrated.saveError).toBeNull();
  expect(migrated.migrationReport).toMatchObject({ logCount: 1, sessionCount: 1, trialCount: 1, skipped: 0 });
  expect(migrated.data.sessions).toMatchObject([{
    sessionId: 'v1-2026-11-19',
    trials: [{
      trialId: 'v1-a',
      modeId: 'mode_c_tenframe',
      question: { taskType: 'complement_10', operands: [3], expectedValue: 7 },
      result: { outcome: 'completed', assistanceLevel: 'independent' },
    }],
  }]);
  expect(localStorage.getItem(key)).toBe(legacy);

  const reopened = await Store.open();
  expect(reopened.saveError).toBeNull();
  expect(reopened.data.sessions).toEqual(migrated.data.sessions);
  expect(reopened.migrationReport).toEqual(migrated.migrationReport);
});
