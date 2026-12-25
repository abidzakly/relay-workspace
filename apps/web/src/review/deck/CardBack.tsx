import { Sparkles } from 'lucide-react';
import { AiInfo } from '@/components/AiInfo';
import { SurfaceAgentSwitch } from '@/components/agent/SurfaceAgentSwitch';
import { useState } from 'react';
import { GeneratedBy } from '@/components/GeneratedBy';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { describeError } from '@/lib/api';
import { useExplain, useHunkExplain } from '@/lib/deckApi';
import { MicButton } from '@/components/MicButton';
import { Spinner } from '@/components/loading';

/**
 * The back of a hunk card after "belum paham" (swipe left): Explain (TL;DR → detail → risks), then "Got it now"
 * or "Ask again" with a free question.
 */
export function CardBack({
  deckId,
  hunkId,
  onUnderstood,
  aiReady,
}: {
  deckId: string;
  hunkId: string;
  onUnderstood: () => void;
  aiReady: boolean;
}) {
  // The plain explanation is usually prefetched by the deck; a follow-up question is a fresh request.
  const [wanted, setWanted] = useState(false);
  const base = useHunkExplain(deckId, hunkId, wanted && aiReady);
  const followUp = useExplain(deckId);
  const [asking, setAsking] = useState(false);
  const [question, setQuestion] = useState('');
  const explain = {
    data: followUp.data ?? base.data,
    isPending: followUp.isPending || (wanted && base.isFetching && !base.data),
    isError: followUp.isError || (!followUp.data && base.isError),
    error: followUp.error ?? base.error,
  };

  const ask = (q?: string) => {
    if (q) followUp.mutate({ scope: 'hunk', hunkId, question: q });
    else setWanted(true);
    setAsking(false);
    setQuestion('');
  };

  return (
    <div className="grid gap-3 rounded-surface border border-primary/30 bg-primary/5 p-3">
      {!explain.data && !explain.isPending && (
        <div className="flex items-center gap-1 justify-self-start">
          <Button onClick={() => ask()} disabled={!aiReady}>
            <Sparkles className="size-4" /> Explain
          </Button>
          <AiInfo feature="explain-hunk" />
        </div>
      )}
      {!aiReady && (
        <p className="text-xs text-muted-foreground">
          AI is not available (Claude or Cursor CLI on this computer / ANTHROPIC_API_KEY). You can
          still continue.
        </p>
      )}
      {explain.isPending && (
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <Spinner className="size-4" /> Explaining…
        </p>
      )}
      {explain.isError && (
        <p className="text-sm text-destructive">{describeError(explain.error)}</p>
      )}
      {explain.data && (
        <div className="grid gap-2 text-sm">
          <p className="text-base font-semibold">{explain.data.tldr}</p>
          <p className="leading-relaxed whitespace-pre-wrap text-muted-foreground">
            {explain.data.detail}
          </p>
          {explain.data.risks.length > 0 && (
            <ul className="grid list-disc gap-1 pl-5 text-warning">
              {explain.data.risks.map((r) => (
                <li key={r}>{r}</li>
              ))}
            </ul>
          )}
          <GeneratedBy by={explain.data.generatedBy} />
        </div>
      )}
      {asking && (
        <div className="grid gap-2">
          <Textarea
            autoFocus
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            placeholder="What is still unclear?"
            className="min-h-16"
          />
          <MicButton onText={(t) => setQuestion((prev) => (prev ? `${prev} ${t}` : t))} />
          <SurfaceAgentSwitch surface="deck" className="justify-self-start" />
          <Button size="sm" disabled={!question.trim()} onClick={() => ask(question.trim())}>
            Send question
          </Button>
        </div>
      )}
      <div className="flex flex-wrap gap-2">
        <Button variant="default" onClick={onUnderstood}>
          Got it now
        </Button>
        {explain.data && !asking && (
          <Button variant="outline" onClick={() => setAsking(true)} disabled={!aiReady}>
            Ask again
          </Button>
        )}
      </div>
    </div>
  );
}
