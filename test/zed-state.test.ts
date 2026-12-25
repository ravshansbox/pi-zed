import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { buildPromptContext, readZedState } from '../src/zed-state.ts';
import { createZedDb } from './fixture.ts';

test('reads the active file and selection for a matching workspace', async () => {
  const dbPath = createZedDb({
    workspacePath: '/work/project',
    bufferPath: '/work/project/a.ts',
    contents: 'one\ntwo\nthree\n',
    selections: [[4, 8]],
  });
  const state = await readZedState({ dbPath, cwd: '/work/project' });
  assert.equal(state.activeFile, '/work/project/a.ts');
  assert.deepEqual(state.openFiles, ['/work/project/a.ts']);
  assert.equal(state.selections[0]?.text, 'two\n');
});

test('matches a cwd inside a directory whose name starts with two dots', async () => {
  const dbPath = createZedDb({
    workspacePath: '/work/project',
    bufferPath: '/work/project/a.ts',
    contents: 'one\n',
  });
  const state = await readZedState({ dbPath, cwd: '/work/project/..cache' });
  assert.equal(state.activeFile, '/work/project/a.ts');
});

test('reads the selection from a file on disk with crlf line endings', async () => {
  const workspacePath = mkdtempSync(path.join(tmpdir(), 'pi-zed-work-'));
  const bufferPath = path.join(workspacePath, 'a.ts');
  writeFileSync(bufferPath, 'one\r\ntwo\r\nthree\r\n');
  const dbPath = createZedDb({ workspacePath, bufferPath, selections: [[8, 14]] });
  const state = await readZedState({ dbPath, cwd: workspacePath });
  assert.equal(state.selections[0]?.text, 'three\n');
  assert.equal(state.selections[0]?.start.line, 3);
});

test('model receives the exact selected lines when the user selects in a file with a byte order mark', async () => {
  const workspacePath = mkdtempSync(path.join(tmpdir(), 'pi-zed-work-'));
  const bufferPath = path.join(workspacePath, 'a.cs');
  writeFileSync(bufferPath, '\uFEFFone\ntwo\nthree\n');
  const dbPath = createZedDb({ workspacePath, bufferPath, selections: [[4, 8]] });
  const state = await readZedState({ dbPath, cwd: workspacePath });
  assert.equal(state.selections[0]?.text, 'two\n');
  assert.equal(state.selections[0]?.start.line, 2);
});

test('model receives open files, then the active file, then selected lines', async () => {
  const dbPath = createZedDb({
    workspacePath: '/work/project',
    bufferPath: '/work/project/a.ts',
    contents: 'one\ntwo\n',
    selections: [[0, 4]],
  });
  const state = await readZedState({ dbPath, cwd: '/work/project' });
  assert.deepEqual(buildPromptContext(state).split('\n').slice(1), [
    'open files:',
    '- /work/project/a.ts',
    'active file: /work/project/a.ts',
    'selected lines:',
    '### /work/project/a.ts:L1-L1',
    '1 | "one"',
  ]);
});

function changeZedDb(dbPath: string, sql: string): void {
  const db = new DatabaseSync(dbPath);
  db.exec(sql);
  db.close();
}

function addEditorPane(dbPath: string, paneId: number, active: number, bufferPath: string): void {
  changeZedDb(
    dbPath,
    `insert into panes values (${paneId}, 1, ${active});
    insert into items values (${paneId}, 1, ${paneId}, 'Editor', 1);
    insert into editors values (${paneId}, 1, '${bufferPath}', '');`,
  );
}

test('pi reads the active file when the user focuses the Zed terminal panel', async () => {
  const dbPath = createZedDb({
    workspacePath: '/work/project',
    bufferPath: '/work/project/a.ts',
    contents: 'one\ntwo\n',
    selections: [[0, 4]],
  });
  changeZedDb(dbPath, 'update panes set active = 0');

  const state = await readZedState({ dbPath, cwd: '/work/project' });

  assert.equal(state.unavailableReason, undefined);
  assert.equal(state.activeFile, '/work/project/a.ts');
  assert.deepEqual(state.openFiles, ['/work/project/a.ts']);
  assert.equal(state.selections[0]?.text, 'one\n');
});

test('pi reads the focused pane file when the user focuses one of two split panes', async () => {
  const dbPath = createZedDb({
    workspacePath: '/work/project',
    bufferPath: '/work/project/a.ts',
  });
  changeZedDb(dbPath, 'update panes set active = 0');
  addEditorPane(dbPath, 2, 1, '/work/project/b.ts');

  const state = await readZedState({ dbPath, cwd: '/work/project' });

  assert.equal(state.activeFile, '/work/project/b.ts');
});

test('pi reads the first editor pane file when no pane has a saved selection and the user focuses outside split panes', async () => {
  const dbPath = createZedDb({
    workspacePath: '/work/project',
    bufferPath: '/work/project/a.ts',
  });
  changeZedDb(dbPath, "update panes set active = 0; update items set kind = 'Terminal'");
  addEditorPane(dbPath, 3, 0, '/work/project/c.ts');
  addEditorPane(dbPath, 2, 0, '/work/project/b.ts');

  const state = await readZedState({ dbPath, cwd: '/work/project' });

  assert.equal(state.activeFile, '/work/project/b.ts');
});

function createSplitZedDb(): string {
  const dbPath = createZedDb({
    workspacePath: '/work/project',
    bufferPath: '/work/project/left.ts',
    contents: 'left one\nleft two\n',
    selections: [[0, 0]],
  });
  changeZedDb(
    dbPath,
    `update panes set active = 0;
    insert into panes values (2, 1, 0);
    insert into items values (2, 1, 2, 'Editor', 1);
    insert into editors values (2, 1, '/work/project/right.ts', 'right one\nright two\n');
    insert into editor_selections values (2, 1, 0, 9);`,
  );
  return dbPath;
}

test('pi reads the split pane file the user last selected in when the user focuses the Zed terminal panel', async () => {
  const dbPath = createSplitZedDb();

  const state = await readZedState({ dbPath, cwd: '/work/project' });

  assert.equal(state.activeFile, '/work/project/right.ts');
  assert.equal(state.selections[0]?.text, 'right one');
});

test('pi reads the first split pane file when the user selects in it again and focuses the Zed terminal panel', async () => {
  const dbPath = createSplitZedDb();
  changeZedDb(
    dbPath,
    `delete from editor_selections where editor_id = 1;
    insert into editor_selections values (1, 1, 0, 8);`,
  );

  const state = await readZedState({ dbPath, cwd: '/work/project' });

  assert.equal(state.activeFile, '/work/project/left.ts');
  assert.equal(state.selections[0]?.text, 'left one');
});

test('pi reads the focused split pane file when the user focuses it after selecting in the other pane', async () => {
  const dbPath = createSplitZedDb();
  changeZedDb(dbPath, 'update panes set active = 1 where pane_id = 1');

  const state = await readZedState({ dbPath, cwd: '/work/project' });

  assert.equal(state.activeFile, '/work/project/left.ts');
});

test('pi reads the last used split pane file when the user has selected more recently in another Zed project', async () => {
  const dbPath = createSplitZedDb();
  changeZedDb(dbPath, 'insert into editor_selections values (1, 2, 0, 0)');

  const state = await readZedState({ dbPath, cwd: '/work/project' });

  assert.equal(state.activeFile, '/work/project/right.ts');
});

test('pi reads the editor selection when the user types in a centre terminal beside it', async () => {
  const dbPath = createZedDb({
    workspacePath: '/work/project',
    bufferPath: '/work/project/a.ts',
    contents: 'one\ntwo\n',
    selections: [[0, 4]],
  });
  changeZedDb(
    dbPath,
    `update panes set active = 0;
    insert into panes values (2, 1, 1);
    insert into items values (2, 1, 2, 'Terminal', 1);`,
  );

  const state = await readZedState({ dbPath, cwd: '/work/project' });

  assert.equal(state.unavailableReason, undefined);
  assert.equal(state.activeFile, '/work/project/a.ts');
  assert.equal(state.selections[0]?.text, 'one\n');
});

test('model receives the exact text and line numbers when the user selects multi-byte characters', async () => {
  const contents = 'naïve 😀 café\nпривет мир\n日本語 text\n';
  const byteRange = (selected: string): [number, number] => {
    const start = Buffer.byteLength(contents.slice(0, contents.indexOf(selected)));
    return [start, start + Buffer.byteLength(selected)];
  };
  const dbPath = createZedDb({
    workspacePath: '/work/project',
    bufferPath: '/work/project/a.ts',
    contents,
    selections: [byteRange('мир\n日本'), byteRange('😀 café')],
  });

  const state = await readZedState({ dbPath, cwd: '/work/project' });

  assert.deepEqual(buildPromptContext(state).split('\n').slice(5), [
    '### /work/project/a.ts:L1-L1',
    '1 | "😀 café"',
    '### /work/project/a.ts:L2-L3',
    '2 | "мир"',
    '3 | "日本"',
  ]);
  assert.deepEqual(
    state.selections.map(({ start, end }) => [start, end]),
    [
      [
        { line: 1, character: 7 },
        { line: 1, character: 14 },
      ],
      [
        { line: 2, character: 8 },
        { line: 3, character: 3 },
      ],
    ],
  );
});

test('pi reads the open files when the user switches to a project search tab in the only pane', async () => {
  const dbPath = createZedDb({ workspacePath: '/work/project', bufferPath: '/work/project/a.ts' });
  changeZedDb(dbPath, 'update items set active = 0');

  const state = await readZedState({ dbPath, cwd: '/work/project' });

  assert.deepEqual(state.openFiles, ['/work/project/a.ts']);
  assert.equal(state.activeFile, undefined);
});

test('pi reads no files or selection when the user has closed the project window in Zed', async () => {
  const dbPath = createZedDb({
    workspacePath: '/work/project',
    bufferPath: '/work/project/a.ts',
    contents: 'one\ntwo\n',
    selections: [[0, 4]],
  });
  changeZedDb(dbPath, 'update workspaces set session_id = null');

  const state = await readZedState({ dbPath, cwd: '/work/project' });

  assert.equal(state.activeFile, undefined);
  assert.deepEqual(state.openFiles, []);
  assert.deepEqual(state.selections, []);
});

test('pi reads the open parent project when the user has closed the subfolder project matching the working directory', async () => {
  const dbPath = createZedDb({ workspacePath: '/repo', bufferPath: '/repo/a.ts' });
  changeZedDb(
    dbPath,
    `insert into workspaces values (2, '/repo/packages/app', '2026-01-02 00:00:00', null);
    insert into panes values (2, 2, 1);
    insert into items values (2, 2, 2, 'Editor', 1);
    insert into editors values (2, 2, '/repo/packages/app/b.ts', '');`,
  );

  const state = await readZedState({ dbPath, cwd: '/repo/packages/app' });

  assert.equal(state.activeFile, '/repo/a.ts');
  assert.deepEqual(state.openFiles, ['/repo/a.ts']);
});
