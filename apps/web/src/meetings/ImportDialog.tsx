import { useMutation, useQueryClient } from '@tanstack/react-query';
import { FileUp, Repeat, Video, X } from 'lucide-react';
import { useMemo, useRef, useState, type ClipboardEvent, type DragEvent } from 'react';
import { useTranslation } from 'react-i18next';
import {
  LOCAL_SOURCE_ID,
  type AiGeneratedBy,
  type CalendarSource,
  type LocalMeetingBatch,
  type LocalMeetingInput,
  type Meeting,
  type MeetingImportRequest,
  type MeetingImportResult,
  type MeetingList,
} from '@relay/shared';
import { AiInfo } from '@/components/AiInfo';
import { Field } from '@/components/Field';
import { GeneratedBy } from '@/components/GeneratedBy';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { describeError, post } from '@/lib/api';
import { calendarKeys } from '@/lib/calendarApi';
import { cn } from '@/lib/utils';
import { targetLabel } from './MeetingDialog';

const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'] as const;
type ImageType = (typeof IMAGE_TYPES)[number];
const MAX_IMAGES = 3;
const MAX_BYTES = 4_500_000;

interface Picked {
  name: string;
  url: string;
  mediaType: ImageType;
  dataBase64: string;
}

const readBase64 = (f: File) =>
  new Promise<string>((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).replace(/^data:[^,]*,/, ''));
    r.onerror = () => reject(r.error ?? new Error('read failed'));
    r.readAsDataURL(f);
  });

interface Row {
  draft: LocalMeetingInput;
  keep: boolean;
  duplicate: boolean;
}

/** Import a schedule: screenshots, pasted text or an .ics file -> drafts to check -> saved in one go. */
export function ImportDialog({
  open,
  onOpenChange,
  targets,
  existing,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  targets: CalendarSource[];
  existing: Meeting[];
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl">
        {open ? (
          <ImportFlow targets={targets} existing={existing} onDone={() => onOpenChange(false)} />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

function ImportFlow({
  targets,
  existing,
  onDone,
}: {
  targets: CalendarSource[];
  existing: Meeting[];
  onDone: () => void;
}) {
  const { t, i18n } = useTranslation();
  const fileInput = useRef<HTMLInputElement>(null);
  const [images, setImages] = useState<Picked[]>([]);
  const [ics, setIcs] = useState<{ name: string; text: string } | null>(null);
  const [text, setText] = useState('');
  const [pickError, setPickError] = useState<string | null>(null);
  const [rows, setRows] = useState<Row[] | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [by, setBy] = useState<AiGeneratedBy | null>(null);
  const [target, setTarget] = useState(LOCAL_SOURCE_ID);
  const [dragging, setDragging] = useState(false);
  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const queryClient = useQueryClient();

  const parse = useMutation({
    mutationFn: (body: MeetingImportRequest) =>
      post<MeetingImportResult>('/api/calendar/import/parse', body),
    onSuccess: (r) => {
      const seen = new Set(existing.map((m) => `${m.title.trim().toLowerCase()}|${m.start}`));
      setRows(
        r.drafts.map((d) => {
          const duplicate = seen.has(`${d.title.trim().toLowerCase()}|${d.start}`);
          return { draft: d, keep: !duplicate, duplicate };
        }),
      );
      setNote(r.note);
      setBy(r.generatedBy);
    },
  });
  const save = useMutation({
    mutationFn: (body: LocalMeetingBatch) => post<MeetingList>('/api/calendar/local/batch', body),
    onSuccess: (list) => {
      queryClient.setQueryData(calendarKeys.meetings, list);
      void queryClient.invalidateQueries({ queryKey: calendarKeys.local });
      onDone();
    },
  });

  const addFiles = async (files: FileList | File[]) => {
    setPickError(null);
    const next = [...images];
    for (const f of Array.from(files)) {
      if (/\.ics$/i.test(f.name) || f.type === 'text/calendar') {
        setIcs({ name: f.name, text: await f.text() });
        continue;
      }
      if (!(IMAGE_TYPES as readonly string[]).includes(f.type)) {
        setPickError(t('meetings.import.notSupported', { name: f.name }));
        continue;
      }
      if (f.size > MAX_BYTES) {
        setPickError(t('meetings.import.tooBig', { name: f.name }));
        continue;
      }
      if (next.length >= MAX_IMAGES) {
        setPickError(t('meetings.import.tooMany'));
        break;
      }
      next.push({
        name: f.name || 'screenshot.png',
        url: URL.createObjectURL(f),
        mediaType: f.type as ImageType,
        dataBase64: await readBase64(f),
      });
    }
    setImages(next);
  };

  const onPaste = (e: ClipboardEvent) => {
    const files = Array.from(e.clipboardData.files);
    if (files.length > 0) {
      e.preventDefault();
      void addFiles(files);
    }
  };
  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setDragging(false);
    void addFiles(e.dataTransfer.files);
  };

  const canRead = !!ics || images.length > 0 || text.trim() !== '';
  const read = () =>
    parse.mutate({
      text,
      images: ics ? [] : images.map(({ mediaType, dataBase64 }) => ({ mediaType, dataBase64 })),
      ics: ics?.text ?? null,
      timeZone,
    });

  const dayName = useMemo(() => {
    const fmt = new Intl.DateTimeFormat(i18n.language, { weekday: 'short' });
    return (d: number) => fmt.format(new Date(Date.UTC(1970, 0, 4 + d, 12)));
  }, [i18n.language]);
  const when = useMemo(
    () =>
      new Intl.DateTimeFormat(i18n.language, {
        weekday: 'short',
        day: 'numeric',
        month: 'short',
        hour: '2-digit',
        minute: '2-digit',
      }),
    [i18n.language],
  );
  const untilFmt = (ymd: string) =>
    new Intl.DateTimeFormat(i18n.language, {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
    }).format(new Date(`${ymd}T12:00:00`));

  if (rows) {
    const kept = rows.filter((r) => r.keep && r.draft.title.trim() !== '');
    return (
      <div className="grid gap-5">
        <DialogHeader>
          <DialogTitle>{t('meetings.import.title')}</DialogTitle>
          <DialogDescription>
            {rows.length > 0
              ? t('meetings.import.found', { count: rows.length })
              : t('meetings.import.none')}
          </DialogDescription>
        </DialogHeader>
        {note ? <p className="text-sm text-muted-foreground">{note}</p> : null}
        {by ? <GeneratedBy by={by} verb="filled" /> : null}
        <ul className="grid max-h-[50vh] gap-2 overflow-y-auto pr-1">
          {rows.map((r, i) => {
            const d = r.draft;
            return (
              <li
                key={i}
                className={cn(
                  'grid grid-cols-[auto_minmax(0,1fr)] items-start gap-3 rounded-control border border-hairline p-3',
                  !r.keep && 'opacity-60',
                )}
              >
                <Switch
                  checked={r.keep}
                  aria-label={t('meetings.import.include', { name: d.title })}
                  onCheckedChange={(on) =>
                    setRows((all) => all!.map((x, j) => (j === i ? { ...x, keep: on } : x)))
                  }
                />
                <div className="grid min-w-0 gap-1">
                  <Input
                    value={d.title}
                    maxLength={300}
                    aria-label={t('meetings.add.name')}
                    onChange={(e) =>
                      setRows((all) =>
                        all!.map((x, j) =>
                          j === i ? { ...x, draft: { ...x.draft, title: e.target.value } } : x,
                        ),
                      )
                    }
                  />
                  <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                    <span className="font-mono tabular-nums">
                      {when.format(d.start)}–
                      {new Intl.DateTimeFormat(i18n.language, {
                        hour: '2-digit',
                        minute: '2-digit',
                      }).format(d.end)}
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <Repeat className="size-3" aria-hidden />
                      {d.repeat
                        ? t('meetings.import.weekly', {
                            days: d.repeat.weekdays.map(dayName).join(', '),
                            until: untilFmt(d.repeat.until),
                          })
                        : t('meetings.import.once')}
                    </span>
                    {d.joinUrl ? (
                      <span className="inline-flex items-center gap-1 text-emphasis">
                        <Video className="size-3" aria-hidden />
                        {new URL(d.joinUrl).hostname}
                      </span>
                    ) : null}
                    {d.place ? <span className="truncate">{d.place}</span> : null}
                    {r.duplicate ? (
                      <span className="text-warning">{t('meetings.import.duplicate')}</span>
                    ) : null}
                  </p>
                </div>
              </li>
            );
          })}
        </ul>
        {targets.length > 1 ? (
          <Field label={t('meetings.add.saveTo')} htmlFor="imp-target">
            <Select id="imp-target" value={target} onChange={(e) => setTarget(e.target.value)}>
              {targets.map((s) => (
                <option key={s.id} value={s.id}>
                  {targetLabel(t, s)}
                </option>
              ))}
            </Select>
          </Field>
        ) : null}
        {save.error ? (
          <p role="alert" className="text-sm text-destructive">
            {describeError(save.error)}
          </p>
        ) : null}
        <DialogFooter className="flex flex-wrap gap-2 sm:justify-between">
          <Button type="button" variant="ghost" onClick={() => setRows(null)}>
            {t('meetings.import.back')}
          </Button>
          <Button
            type="button"
            disabled={kept.length === 0 || save.isPending}
            onClick={() =>
              save.mutate({
                meetings: kept.map((r) => ({ ...r.draft, title: r.draft.title.trim() })),
                target,
              })
            }
          >
            {save.isPending
              ? t('meetings.import.saving')
              : t('meetings.import.save', { count: kept.length })}
          </Button>
        </DialogFooter>
      </div>
    );
  }

  return (
    <div className="grid gap-5" onPaste={onPaste}>
      <DialogHeader>
        <div className="flex items-center gap-1">
          <DialogTitle>{t('meetings.import.title')}</DialogTitle>
          <AiInfo feature="meeting-import" />
        </div>
        <DialogDescription>{t('meetings.import.lede')}</DialogDescription>
      </DialogHeader>

      <div
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={onDrop}
        className={cn(
          'grid place-items-center gap-3 rounded-control border border-dashed border-hairline px-4 py-8 text-center transition-colors',
          dragging && 'border-foreground bg-accent',
        )}
      >
        <FileUp className="size-6 text-muted-foreground" aria-hidden />
        <p className="text-sm text-muted-foreground">{t('meetings.import.drop')}</p>
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={() => fileInput.current?.click()}
        >
          {t('meetings.import.pick')}
        </Button>
        <input
          ref={fileInput}
          type="file"
          multiple
          hidden
          accept="image/png,image/jpeg,image/gif,image/webp,.ics,text/calendar"
          onChange={(e) => {
            if (e.target.files) void addFiles(e.target.files);
            e.target.value = '';
          }}
        />
      </div>

      {images.length > 0 || ics ? (
        <ul className="flex flex-wrap gap-3">
          {images.map((img, i) => (
            <li key={img.url} className="relative">
              <img
                src={img.url}
                alt={img.name}
                className="h-24 w-32 rounded-control border border-hairline object-cover"
              />
              <Button
                type="button"
                size="icon"
                variant="secondary"
                className="absolute -top-2 -right-2 size-6 rounded-full"
                aria-label={t('meetings.import.removeFile', { name: img.name })}
                onClick={() => {
                  URL.revokeObjectURL(img.url);
                  setImages((all) => all.filter((_, j) => j !== i));
                }}
              >
                <X className="size-3" aria-hidden />
              </Button>
            </li>
          ))}
          {ics ? (
            <li className="inline-flex items-center gap-2 rounded-control border border-hairline px-3 py-2 text-sm">
              {ics.name}
              <Button
                type="button"
                size="icon"
                variant="ghost"
                className="size-6"
                aria-label={t('meetings.import.removeFile', { name: ics.name })}
                onClick={() => setIcs(null)}
              >
                <X className="size-3" aria-hidden />
              </Button>
            </li>
          ) : null}
        </ul>
      ) : null}
      {pickError ? <p className="text-sm text-destructive">{pickError}</p> : null}

      <Field label={t('meetings.import.text')} htmlFor="imp-text">
        <Textarea
          id="imp-text"
          rows={4}
          value={text}
          maxLength={20_000}
          onChange={(e) => setText(e.target.value)}
          placeholder={t('meetings.import.textPlaceholder')}
        />
      </Field>

      {parse.error ? (
        <p role="alert" className="text-sm text-destructive">
          {describeError(parse.error)}
        </p>
      ) : null}

      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone}>
          {t('meetings.add.cancel')}
        </Button>
        <Button type="button" disabled={!canRead || parse.isPending} onClick={read}>
          {parse.isPending ? t('meetings.import.reading') : t('meetings.import.read')}
        </Button>
      </DialogFooter>
    </div>
  );
}
