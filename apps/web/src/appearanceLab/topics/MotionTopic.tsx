import { Upload } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { DropOverlay } from '@/components/dropzone/DropOverlay';
import { useDropzone, type DragPreview } from '@/components/dropzone/useDropzone';
import { Spinner } from '@/components/loading';
import { toast } from '@/components/toast';
import { LOADER_STYLES, useLoaderStore, type LoaderStyle } from '@/store/loader';
import { DROP_STYLES, useDropStore, type DropStyle } from '@/store/dropzone';
import { Group, Tile, TopicHead } from '../parts';

const LOADER_NAME = {
  baton: 'settings.appearance.loaderBaton',
  orb: 'settings.appearance.loaderOrb',
  ink: 'settings.appearance.loaderInk',
} as const satisfies Record<LoaderStyle, string>;

const DROP_NAME = {
  veil: 'settings.appearance.dropVeil',
  pad: 'settings.appearance.dropPad',
} as const satisfies Record<DropStyle, string>;

const SAMPLE: DragPreview = {
  items: [{ type: 'image/png', ok: true }],
  rejected: false,
  reason: null,
};

/** Every loader playing live, the drop looks side by side, and a box to drag a real file onto. */
export function MotionTopic() {
  const { t } = useTranslation();
  const loader = useLoaderStore((s) => s.style);
  const setLoader = useLoaderStore((s) => s.setStyle);
  const drop = useDropStore((s) => s.style);
  const setDrop = useDropStore((s) => s.setStyle);
  return (
    <div className="grid gap-5">
      <TopicHead
        intro={t('appearanceLab.motion.intro')}
        onReset={() => {
          setLoader('baton');
          setDrop('veil');
        }}
      />
      <Group title={t('appearanceLab.motion.loaders')}>
        <div
          className="grid grid-cols-3 gap-3"
          role="radiogroup"
          aria-label={t('appearanceLab.motion.loaders')}
        >
          {LOADER_STYLES.map((id) => (
            <Tile
              key={id}
              ringId="loader"
              on={loader === id}
              onPick={() => setLoader(id)}
              label={t(LOADER_NAME[id])}
            >
              <span className="grid h-20 place-items-center rounded-xl bg-muted/40">
                <Spinner variant={id} className="size-10" />
              </span>
            </Tile>
          ))}
        </div>
      </Group>
      <Group title={t('appearanceLab.motion.drop')}>
        <div className="grid gap-3 sm:grid-cols-3">
          <div className="contents" role="radiogroup" aria-label={t('appearanceLab.motion.drop')}>
            {DROP_STYLES.map((id) => (
              <Tile
                key={id}
                ringId="drop"
                on={drop === id}
                onPick={() => setDrop(id)}
                label={t(DROP_NAME[id])}
              >
                <span className="relative block h-20 overflow-hidden rounded-xl border border-border">
                  <span aria-hidden className="grid gap-1.5 p-3">
                    <span className="h-1.5 w-3/4 rounded-full bg-muted" />
                    <span className="h-1.5 w-1/2 rounded-full bg-muted" />
                  </span>
                  <DropOverlay drag={SAMPLE} title="" compact style={id} />
                </span>
              </Tile>
            ))}
          </div>
          <TryDrop />
        </div>
      </Group>
    </div>
  );
}

/** A real drop area in the chosen look. It only counts the files; nothing is read or uploaded. */
function TryDrop() {
  const { t } = useTranslation();
  const dz = useDropzone({}, (files) =>
    toast.success(t('appearanceLab.motion.dropped', { count: files.length })),
  );
  return (
    <div
      {...dz.bind}
      className="relative grid min-h-32 place-items-center rounded-2xl border border-dashed border-foreground/25 p-4 text-center"
    >
      <span className="grid justify-items-center gap-2 text-xs text-muted-foreground">
        <Upload className="size-5" />
        {t('appearanceLab.motion.dropTry')}
      </span>
      <DropOverlay
        drag={dz.drag}
        title={t('appearanceLab.motion.dropTitle')}
        hint={t('appearanceLab.motion.dropHint')}
        compact
      />
    </div>
  );
}
