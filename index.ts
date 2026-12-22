import type { ExtensionAPI, ExtensionContext } from '@earendil-works/pi-coding-agent';
import { Text } from '@earendil-works/pi-tui';
import { Type } from 'typebox';
import {
  buildPromptContext,
  formatWidgetLines,
  hasZedContext,
  readZedState,
  type ZedState,
} from './src/zed-state.ts';

const widgetId = 'pi-zed';
const refreshMs = 1000;
const contextMessageType = 'zed-context';
const contextMessageNote = 'as of this prompt; replaces earlier zed context.';

function stateResult(state: ZedState, available: string) {
  const text = state.unavailableReason ? `zed unavailable: ${state.unavailableReason}` : available;
  return { content: [{ type: 'text' as const, text }], details: state };
}

export default function (pi: ExtensionAPI) {
  let timer: ReturnType<typeof setInterval> | undefined;
  let active = false;

  async function refreshWidget(ctx: Pick<ExtensionContext, 'cwd' | 'ui'>): Promise<void> {
    const state = await readZedState({ cwd: ctx.cwd });
    if (!active) return;
    const lines = formatWidgetLines(state);
    if (lines.length === 0) {
      ctx.ui.setWidget(widgetId, undefined);
      return;
    }

    ctx.ui.setWidget(
      widgetId,
      (_tui, theme) => {
        const body = lines
          .map((line) => line.map((segment) => theme.fg(segment.role, segment.text)).join(''))
          .join('\n');
        return new Text(body, 0, 0);
      },
      { placement: 'aboveEditor' },
    );
  }

  pi.on('session_start', async (_event, ctx) => {
    active = true;
    await refreshWidget(ctx);
    if (!active) return;
    timer = setInterval(() => {
      refreshWidget(ctx).catch(() => {
        if (!active) return;
        ctx.ui.setWidget(
          widgetId,
          (_tui, theme) => new Text(theme.fg('dim', 'zed: unable to refresh'), 0, 0),
          { placement: 'aboveEditor' },
        );
      });
    }, refreshMs);
  });

  pi.on('session_shutdown', (_event, ctx) => {
    active = false;
    if (timer) clearInterval(timer);
    timer = undefined;
    ctx.ui.setWidget(widgetId, undefined);
  });

  pi.on('before_agent_start', async (_event, ctx) => {
    const state = await readZedState({ cwd: ctx.cwd });
    await refreshWidget(ctx);
    if (state.readFailed) return;
    const previous = ctx.sessionManager
      .buildSessionProjection()
      .messages.filter(
        (message) => message.role === 'custom' && message.customType === contextMessageType,
      )
      .at(-1);
    if (!previous && !hasZedContext(state)) return;
    const content = `${contextMessageNote}\n${buildPromptContext(state)}`;
    if (previous?.role === 'custom' && previous.content === content) return;
    return {
      message: {
        customType: contextMessageType,
        content,
        display: false,
      },
    };
  });

  pi.registerTool({
    name: 'zed_current_context',
    label: 'zed current context',
    description: "return zed's active file, open files, and selected text for the current project.",
    promptSnippet:
      'read current zed active file, open files, selected line ranges, and selected text',
    promptGuidelines: [
      'use zed_current_context when the user asks about what is open or selected in zed.',
    ],
    parameters: Type.Object({}),
    async execute(_toolCallId, _params, _signal, _onUpdate, ctx) {
      const state = await readZedState({ cwd: ctx.cwd });
      return stateResult(state, buildPromptContext(state));
    },
  });
}
