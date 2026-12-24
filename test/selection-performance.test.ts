import assert from 'node:assert/strict';
import { monitorEventLoopDelay } from 'node:perf_hooks';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { readZedState } from '../src/zed-state.ts';
import { createZedDb } from './fixture.ts';

test('pi stays responsive when the user selects many occurrences in a large file', async () => {
  const line = 'const value = computeSomething(input, options);\n';
  const contents = line.repeat(3000);
  const selections = Array.from({ length: 30 }, (_, index): [number, number] => {
    const start = index * 100 * line.length + 6;
    return [start, start + 5];
  });
  const dbPath = createZedDb({
    workspacePath: '/work/project',
    bufferPath: '/work/project/a.ts',
    contents,
    selections,
  });
  const histogram = monitorEventLoopDelay({ resolution: 5 });
  histogram.enable();
  await delay(50);

  const state = await readZedState({ dbPath, cwd: '/work/project' });
  await delay(50);
  histogram.disable();

  assert.equal(state.selections.length, 30);
  const longestStallMs = histogram.max / 1e6;
  assert.ok(longestStallMs < 100, `event loop blocked for ${Math.round(longestStallMs)} ms`);
});
