import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { SendHorizontal } from 'lucide-react';
import type { BuildChatTurn } from '@relay/shared';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { Markdown } from '@/components/Markdown';
import { Spinner } from '@/components/loading';
import { describeError } from '@/lib/api';
import { useBuildChat } from '@/lib/buildApi';

/** Inline code in AI text: tinted so names and files stand out. `!`: `.md code` is unlayered CSS. */
export const CODE_HL = '[&_code]:bg-primary/10! [&_code]:font-medium [&_code]:text-primary-ink';

/**
 * Follow-up questions on a failed build's diagnosis: the turns, a few starter questions, and the box. Used under the
 * diagnosis on Builds and in the agent bubble; the server keeps the turns on the job.
 */
export function BuildChatThread({
  jobId,
  repo,
  kept,
}: {
  jobId: string;
  repo: string;
  /** The turns kept on the job, shown again after a reload. */
  kept: BuildChatTurn[];
}) {
  const { t } = useTranslation();
  const chat = useBuildChat(jobId);
  const [turns, setTurns] = useState<BuildChatTurn[]>(kept);
  const [text, setText] = useState('');

  const ask = (question: string) => {
    const q = question.trim();
    if (!q || chat.isPending) return;
    const history = turns;
    setTurns([...history, { role: 'user', text: q }]);
    setText('');
    chat.mutate(
      { question: q, history },
      {
        onSuccess: (r) => setTurns((now) => [...now, { role: 'assistant', text: r.answer }]),
        onError: () => {
          setTurns(history);
          setText(q);
        },
      },
    );
  };

  const suggestions = ['why', 'change', 'skip'] as const;

  return (
    <>
      {turns.length > 0 && (
        <ul className="grid gap-2 text-sm">
          {turns.map((turn, i) =>
            turn.role === 'user' ? (
              <li
                key={i}
                className="ml-auto max-w-[85%] rounded-control bg-foreground/[0.06] px-2.5 py-1.5 leading-relaxed whitespace-pre-wrap"
              >
                {turn.text}
              </li>
            ) : (
              <li key={i}>
                <Markdown source={turn.text} repo={repo} className={`leading-relaxed ${CODE_HL}`} />
              </li>
            ),
          )}
        </ul>
      )}
      {chat.isPending && (
        <p className="flex items-center gap-2 text-xs text-muted-foreground">
          <Spinner className="size-3.5" aria-hidden /> {t('builds.diagnose.ask.thinking')}
        </p>
      )}
      {chat.error && <p className="text-xs text-destructive">{describeError(chat.error)}</p>}
      {turns.length === 0 && (
        <div className="flex flex-wrap gap-1.5">
          {suggestions.map((s) => (
            <button
              key={s}
              type="button"
              disabled={chat.isPending}
              onClick={() => ask(t(`builds.diagnose.ask.suggestions.${s}`))}
              className="rounded-full border border-hairline bg-background/70 px-2.5 py-1 text-xs hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none disabled:opacity-50"
            >
              {t(`builds.diagnose.ask.suggestions.${s}`)}
            </button>
          ))}
        </div>
      )}
      <form
        className="flex items-end gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          ask(text);
        }}
      >
        <Textarea
          value={text}
          rows={1}
          placeholder={t('builds.diagnose.ask.placeholder')}
          aria-label={t('builds.diagnose.ask.placeholder')}
          className="max-h-40 min-h-9 resize-y text-sm"
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              ask(text);
            }
          }}
        />
        <Button
          type="submit"
          size="icon"
          variant="outline"
          disabled={!text.trim() || chat.isPending}
          aria-label={t('builds.diagnose.ask.send')}
          title={t('builds.diagnose.ask.send')}
        >
          <SendHorizontal className="size-4" aria-hidden />
        </Button>
      </form>
    </>
  );
}
