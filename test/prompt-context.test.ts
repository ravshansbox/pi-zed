import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { test, type TestContext } from 'node:test';
import { SessionManager } from '@earendil-works/pi-coding-agent';
import extension from '../index.ts';
import { createZedDb, type FixtureOptions } from './fixture.ts';

type Handler = (event: unknown, ctx: unknown) => Promise<unknown>;

const project: FixtureOptions = {
  workspacePath: '/work/project',
  bufferPath: '/work/project/a.ts',
  contents: 'one\ntwo\n',
  selections: [[0, 4]],
};

function startSession(t: TestContext) {
  const handlers = new Map<string, Handler>();
  extension({
    on: (name: string, handler: Handler) => handlers.set(name, handler),
    registerTool: () => {},
  } as never);
  const sessionManager = SessionManager.inMemory('/work/project');
  const ctx = { cwd: '/work/project', sessionManager, ui: { setWidget: () => {} } };
  t.after(() => delete process.env['PI_ZED_DB']);

  return {
    sessionManager,
    showInZed(options: FixtureOptions) {
      process.env['PI_ZED_DB'] = createZedDb(options);
    },
    breakZed() {
      const dbPath = createZedDb(project);
      writeFileSync(dbPath, 'not a database');
      process.env['PI_ZED_DB'] = dbPath;
    },
    async prompt(): Promise<string | undefined> {
      const result = (await handlers.get('before_agent_start')?.({}, ctx)) as
        | { message: { customType: string; content: string; display: boolean } }
        | undefined;
      if (!result) return undefined;
      const { customType, content, display } = result.message;
      sessionManager.appendCustomMessageEntry(customType, content, display);
      return content;
    },
  };
}

test('model receives zed context once while zed stays unchanged', async (t) => {
  const session = startSession(t);
  session.showInZed(project);

  assert.match((await session.prompt()) ?? '', /as of this prompt; replaces earlier zed context/);
  assert.equal(await session.prompt(), undefined);
});

test('model receives new zed context when the user changes the selection', async (t) => {
  const session = startSession(t);
  session.showInZed(project);
  await session.prompt();
  session.showInZed({ ...project, selections: [[4, 8]] });

  assert.match((await session.prompt()) ?? '', /2 \| "two"/);
});

test('model learns once that the zed context is gone when the user leaves the project', async (t) => {
  const session = startSession(t);
  session.showInZed(project);
  await session.prompt();
  session.showInZed({ ...project, workspacePath: '/work/other' });

  assert.match((await session.prompt()) ?? '', /active file: none/);
  assert.equal(await session.prompt(), undefined);
});

test('model receives nothing when zed is outside the project from the start', async (t) => {
  const session = startSession(t);
  session.showInZed({ ...project, workspacePath: '/work/other' });

  assert.equal(await session.prompt(), undefined);
});

test('model receives nothing when reading zed fails', async (t) => {
  const session = startSession(t);
  session.showInZed(project);
  await session.prompt();
  session.breakZed();

  assert.equal(await session.prompt(), undefined);
});

test('model receives zed context again after compaction removes it', async (t) => {
  const session = startSession(t);
  session.showInZed(project);
  const first = await session.prompt();
  const keptId = session.sessionManager.appendMessage({
    role: 'user',
    content: 'hello',
    timestamp: 0,
  });
  session.sessionManager.appendCompaction('summary', keptId, 100);

  assert.equal(await session.prompt(), first);
});
