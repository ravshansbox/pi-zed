import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test, type TestContext } from 'node:test';
import { SessionManager } from '@earendil-works/pi-coding-agent';
import extension from '../index.ts';
import { createZedDb } from './fixture.ts';

type Handler = (event: unknown, ctx: unknown) => Promise<unknown>;

interface Tool {
  execute: (
    toolCallId: string,
    params: unknown,
    signal: undefined,
    onUpdate: undefined,
    ctx: unknown,
  ) => Promise<{ content: { text: string }[] }>;
}

function startSession(t: TestContext) {
  const workspacePath = mkdtempSync(path.join(tmpdir(), 'pi-zed-work-'));
  const bufferPath = path.join(workspacePath, 'a.ts');
  writeFileSync(bufferPath, 'one\ntwo\nthree\n');
  const dbPath = createZedDb({ workspacePath, bufferPath, selections: [[4, 8]] });
  process.env['PI_ZED_DB'] = dbPath;
  t.after(() => delete process.env['PI_ZED_DB']);

  const handlers = new Map<string, Handler>();
  let tool: Tool | undefined;
  extension({
    on: (name: string, handler: Handler) => handlers.set(name, handler),
    registerTool: (registered: Tool) => (tool = registered),
  } as never);
  const sessionManager = SessionManager.inMemory(workspacePath);
  let widget = '';
  const ctx = {
    cwd: workspacePath,
    sessionManager,
    ui: {
      setWidget: (_id: string, factory: unknown) => {
        if (typeof factory !== 'function') {
          widget = '';
          return;
        }
        const theme = { fg: (_role: string, text: string) => text };
        widget = factory({}, theme).render(200).join('\n').trimEnd();
      },
    },
  };

  return {
    async start() {
      await handlers.get('session_start')?.({}, ctx);
      t.after(() => handlers.get('session_shutdown')?.({}, ctx));
    },
    editFile() {
      writeFileSync(bufferPath, 'zero\none\ntwo\nthree\n');
    },
    selectInZed(start: number, end: number) {
      const db = new DatabaseSync(dbPath);
      db.prepare('update editor_selections set start = ?, end = ?').run(start, end);
      db.close();
    },
    widget: () => widget,
    async currentContext(): Promise<string> {
      const result = await tool?.execute('call', {}, undefined, undefined, ctx);
      return result?.content[0]?.text ?? '';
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

test('model receives no selected lines after pi edits the file open in Zed', async (t) => {
  const session = startSession(t);
  assert.match((await session.prompt()) ?? '', /L2-L2\n2 \| "two"$/);
  assert.equal(await session.prompt(), undefined);
  session.editFile();

  assert.match((await session.prompt()) ?? '', /selected lines:\n- none$/);
  assert.equal(await session.prompt(), undefined);
});

test('model receives the new selection when the user selects again after an outside edit', async (t) => {
  const session = startSession(t);
  await session.prompt();
  session.editFile();
  await session.prompt();
  session.selectInZed(13, 19);

  assert.match((await session.prompt()) ?? '', /L4-L4\n4 \| "three"$/);
});

test('zed_current_context returns no selected lines after the file open in Zed changes', async (t) => {
  const session = startSession(t);
  assert.match(await session.currentContext(), /L2-L2\n2 \| "two"$/);
  session.editFile();

  assert.match(await session.currentContext(), /selected lines:\n- none$/);
  assert.match(await session.currentContext(), /selected lines:\n- none$/);
});

test('user sees no line numbers in the widget after the file open in Zed changes', async (t) => {
  const session = startSession(t);
  await session.start();
  await session.prompt();
  assert.equal(session.widget(), 'zed: a.ts:L2-L2');
  session.editFile();
  await session.prompt();

  assert.equal(session.widget(), 'zed: a.ts');
});
