import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { setTimeout as delay } from 'node:timers/promises';
import { mock, test } from 'node:test';
import extension from '../index.ts';
import { createZedDb } from './fixture.ts';

type Handler = (event: unknown, ctx: unknown) => unknown;

type Tool = {
  execute: (...args: unknown[]) => Promise<{ content: { text: string }[] }>;
};

function load() {
  const handlers = new Map<string, Handler>();
  const tools: Tool[] = [];
  const pi = {
    on: (name: string, handler: Handler) => handlers.set(name, handler),
    registerTool: (tool: Tool) => tools.push(tool),
  };
  extension(pi as never);
  return Object.assign(handlers, { tools });
}

async function callContextTool(cwd: string): Promise<string> {
  const result = await load().tools[0]?.execute('id', {}, undefined, undefined, { cwd });
  return result?.content[0]?.text ?? '';
}

test('does not touch a stale context after session shutdown', async (t) => {
  process.env['PI_ZED_DB'] = createZedDb({
    workspacePath: '/work/project',
    bufferPath: '/work/project/a.ts',
    contents: 'one\n',
  });
  t.after(() => delete process.env['PI_ZED_DB']);
  mock.timers.enable({ apis: ['setInterval'] });
  t.after(() => mock.timers.reset());

  let stale = false;
  const widgetCallsAfterShutdown: unknown[] = [];
  const ui = {
    setWidget: (...args: unknown[]) => {
      if (stale) widgetCallsAfterShutdown.push(args);
    },
  };
  const ctx = {
    get cwd() {
      if (stale) throw new Error('stale ctx');
      return '/work/project';
    },
    get ui() {
      if (stale) throw new Error('stale ctx');
      return ui;
    },
  };
  const rejections: unknown[] = [];
  const onRejection = (reason: unknown) => rejections.push(reason);
  process.on('unhandledRejection', onRejection);
  t.after(() => process.off('unhandledRejection', onRejection));

  const handlers = load();
  await handlers.get('session_start')?.({}, ctx);
  mock.timers.tick(1000);
  await handlers.get('session_shutdown')?.({}, ctx);
  stale = true;
  await delay(300);

  assert.deepEqual(rejections, []);
  assert.deepEqual(widgetCallsAfterShutdown, []);
});

test('shows the widget in the statusline colour', async (t) => {
  process.env['PI_ZED_DB'] = createZedDb({
    workspacePath: '/work/project',
    bufferPath: '/work/project/a.ts',
    contents: 'one\n',
  });
  t.after(() => delete process.env['PI_ZED_DB']);

  let rendered = '';
  const ctx = {
    cwd: '/work/project',
    ui: {
      setWidget: (_id: string, factory: unknown) => {
        if (typeof factory !== 'function') return;
        const theme = { fg: (role: string, text: string) => `<${role}>${text}</${role}>` };
        rendered = factory({}, theme).render(80).join('\n').trimEnd();
      },
    },
  };

  const handlers = load();
  await handlers.get('session_start')?.({}, ctx);
  await handlers.get('session_shutdown')?.({}, ctx);

  assert.match(rendered, /^<dim>zed: .*<\/dim>$/);
});

test('shows the widget above the editor', async (t) => {
  process.env['PI_ZED_DB'] = createZedDb({
    workspacePath: '/work/project',
    bufferPath: '/work/project/a.ts',
    contents: 'one\n',
  });
  t.after(() => delete process.env['PI_ZED_DB']);

  const placements: unknown[] = [];
  const ctx = {
    cwd: '/work/project',
    ui: {
      setWidget: (_id: string, factory: unknown, options?: { placement?: string }) => {
        if (typeof factory === 'function') placements.push(options?.placement);
      },
    },
  };

  const handlers = load();
  await handlers.get('session_start')?.({}, ctx);
  await handlers.get('session_shutdown')?.({}, ctx);

  assert.deepEqual(placements, ['aboveEditor']);
});

test('model receives open files when the user switches to a terminal tab in the editor pane', async (t) => {
  const dbPath = createZedDb({ workspacePath: '/work/project', bufferPath: '/work/project/a.ts' });
  const db = new DatabaseSync(dbPath);
  db.exec(`update items set active = 0; insert into items values (2, 1, 1, 'Terminal', 1);`);
  db.close();
  process.env['PI_ZED_DB'] = dbPath;
  t.after(() => delete process.env['PI_ZED_DB']);

  const text = await callContextTool('/work/project');

  assert.match(text, /- \/work\/project\/a\.ts/);
  assert.match(text, /^active file: none$/m);
  assert.match(text, /zed unavailable: active zed item is not an editor/);
});

test('model receives the unavailable reason when the zed database cannot be read', async (t) => {
  const dbPath = createZedDb({ workspacePath: '/work/project', bufferPath: '/work/project/a.ts' });
  writeFileSync(dbPath, 'not a database');
  process.env['PI_ZED_DB'] = dbPath;
  t.after(() => delete process.env['PI_ZED_DB']);

  const text = await callContextTool('/work/project');

  assert.match(text, /zed unavailable: [\s\S]*not a database/);
});
