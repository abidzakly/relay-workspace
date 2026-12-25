import { FolderOpen, MessagesSquare } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Spinner } from '@/components/loading';
import { useChatConfig, usePickChatFolder, useSaveChatHome } from '@/lib/chatApi';
import { ErrorAlert } from './SectionCard';

/**
 * Settings → Workspaces → Chats: where Cockpit chats keep their folders, and where the host lets them run. Chats are
 * not limited to the workspaces above.
 */
export function ChatFoldersBlock() {
  const { t } = useTranslation();
  const config = useChatConfig();
  const save = useSaveChatHome();
  const pick = usePickChatFolder();
  const [home, setHome] = useState('');
  useEffect(() => {
    if (config.data) setHome(config.data.home);
  }, [config.data]);
  if (!config.data?.supported) return null;
  const roots = config.data.roots;
  return (
    <section className="mt-6 grid gap-3 border-t border-hairline pt-5">
      <h3 className="flex items-center gap-2 text-sm font-semibold">
        <MessagesSquare className="size-4" aria-hidden /> {t('settings.chats.title')}
      </h3>
      <p className="text-sm text-muted-foreground">
        {t('settings.chats.description', { roots: roots.join(', ') })}
      </p>
      <form
        className="grid gap-1.5"
        onSubmit={(e) => {
          e.preventDefault();
          if (home.trim()) save.mutate(home.trim());
        }}
      >
        <Label htmlFor="chat-home">{t('settings.chats.home')}</Label>
        <div className="flex flex-wrap gap-2">
          <Input
            id="chat-home"
            value={home}
            onChange={(e) => setHome(e.target.value)}
            className="min-w-0 flex-1 font-mono text-xs"
          />
          <Button
            type="button"
            variant="secondary"
            disabled={pick.isPending}
            onClick={() =>
              pick.mutate(
                {},
                {
                  onSuccess: (r) => {
                    if (r.status === 'picked') setHome(r.path);
                  },
                },
              )
            }
          >
            {pick.isPending ? <Spinner className="size-4" /> : <FolderOpen className="size-4" />}
            {t('settings.chats.pick')}
          </Button>
          <Button
            type="submit"
            disabled={!home.trim() || home.trim() === config.data.home || save.isPending}
          >
            {save.isPending && <Spinner className="size-4" />}
            {t('settings.chats.save')}
          </Button>
        </div>
        <p className="text-2xs text-muted-foreground">{t('settings.chats.homeHint')}</p>
      </form>
      <ErrorAlert error={save.error ?? pick.error ?? config.error} />
    </section>
  );
}
