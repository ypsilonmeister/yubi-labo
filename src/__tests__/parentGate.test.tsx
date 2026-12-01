// @vitest-environment jsdom

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ParentGate } from '../app/ParentGate';

let host: HTMLDivElement;
let root: Root;
const onOpen = vi.fn();

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.useFakeTimers({ toFake: ['performance', 'requestAnimationFrame', 'cancelAnimationFrame'] });
  // 最初の押下時刻も 0 より大きくする。
  vi.advanceTimersByTime(100);
  onOpen.mockClear();
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
  act(() => root.render(<ParentGate onOpen={onOpen} />));
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function pointer(side: 'L' | 'R', type: 'pointerdown' | 'pointerup' | 'pointercancel') {
  act(() => {
    host.querySelector('.gate-' + side)!.dispatchEvent(new Event(type, { bubbles: true, cancelable: true }));
  });
}

function advance(ms: number) {
  act(() => vi.advanceTimersByTime(ms));
}

it('両隅を1.5秒長押しすると1回だけ開く', () => {
  pointer('L', 'pointerdown');
  pointer('R', 'pointerdown');
  advance(1499);
  expect(onOpen).not.toHaveBeenCalled();
  advance(17);
  expect(onOpen).toHaveBeenCalledTimes(1);
  advance(1500);
  expect(onOpen).toHaveBeenCalledTimes(1);
});

it('左の長押し後、3秒以内に右の長押しを始めると開く', () => {
  pointer('L', 'pointerdown');
  advance(1516);
  pointer('L', 'pointerup');
  expect(onOpen).not.toHaveBeenCalled();
  advance(2900);
  pointer('R', 'pointerdown');
  advance(1499);
  expect(onOpen).not.toHaveBeenCalled();
  advance(17);
  expect(onOpen).toHaveBeenCalledTimes(1);
});

it.each(['pointerup', 'pointercancel'] as const)('片隅の %s で長押しを中断できる', (release) => {
  pointer('L', 'pointerdown');
  pointer('R', 'pointerdown');
  advance(1000);
  pointer('L', release);
  advance(2000);
  expect(onOpen).not.toHaveBeenCalled();
});

it('左の長押しから3秒を過ぎて右を押しても開かない', () => {
  pointer('L', 'pointerdown');
  advance(1516);
  pointer('L', 'pointerup');
  advance(3100);
  pointer('R', 'pointerdown');
  advance(1600);
  expect(onOpen).not.toHaveBeenCalled();
});
