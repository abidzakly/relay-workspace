import { describe, expect, it } from 'vitest';
import { grillOf, grillProtocol, withGrill } from './grill';

describe('grill', () => {
  it('wraps a message and gives back only what the user wrote', () => {
    const sent = withGrill('Add dark mode to settings');
    expect(sent).toContain('Grill me before you plan.');
    expect(grillOf(sent)).toEqual({ grill: true, text: 'Add dark mode to settings' });
  });

  it('keeps what the server appends after the message (attachments)', () => {
    const sent = `${withGrill('See @shot.png')}\n\nAttachments saved on this machine.\n- /tmp/user-1-shot.png`;
    expect(grillOf(sent).text).toBe(
      'See @shot.png\n\nAttachments saved on this machine.\n- /tmp/user-1-shot.png',
    );
  });

  it('leaves an ordinary message alone', () => {
    expect(grillOf('hello')).toEqual({ grill: false, text: 'hello' });
    expect(grillOf('[Relay grill] but never closed')).toEqual({
      grill: false,
      text: '[Relay grill] but never closed',
    });
  });

  it('fills in the subject', () => {
    const p = grillProtocol({ about: 'the threads that need a decision', done: 'all visited' });
    expect(p).toContain('relentlessly about the threads that need a decision, until');
    expect(p).toContain('the frontier is empty: all visited, nothing');
  });

  it('asks for choices: the question tool, else the relay-questions block', () => {
    const p = grillProtocol({ about: 'x', done: 'y' });
    expect(p).toContain('AskUserQuestion');
    expect(p).toContain('(Recommended)');
    expect(p).toContain('```relay-questions');
    expect(p).not.toContain('➡️');
  });
});
