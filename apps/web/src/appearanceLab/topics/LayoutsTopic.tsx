import { useTranslation } from 'react-i18next';
import { CockpitThumb } from '@/settings/CockpitLayoutPicker';
import { COCKPIT_LAYOUTS, useCockpitLayout, type CockpitLayout } from '@/store/cockpitLayout';
import { useUiStore, type CoreMode, type CoreScope, type HomeMode } from '@/store/ui';
import { Choices, Group, Tile, TopicHead } from '../parts';

const COCKPIT_NAME = {
  focus: 'settings.appearance.cockpitFocus',
  classic: 'settings.appearance.cockpitClassic',
} as const satisfies Record<CockpitLayout, string>;

/** Where things sit: the Cockpit, the landing page, the Overview core and its progress scope. */
export function LayoutsTopic() {
  const { t } = useTranslation();
  const cockpit = useCockpitLayout((s) => s.layout);
  const setCockpit = useCockpitLayout((s) => s.setLayout);
  const homeMode = useUiStore((s) => s.homeMode);
  const setHomeMode = useUiStore((s) => s.setHomeMode);
  const mode3d = useUiStore((s) => s.mode3d);
  const setMode3d = useUiStore((s) => s.setMode3d);
  const scope = useUiStore((s) => s.scope);
  const setScope = useUiStore((s) => s.setScope);
  return (
    <div className="grid gap-5">
      <TopicHead
        intro={t('appearanceLab.layouts.intro')}
        onReset={() => {
          setCockpit('focus');
          setHomeMode('scene');
          setMode3d('S');
          setScope('cycle');
        }}
      />
      <Group title={t('appearanceLab.layouts.cockpit')}>
        <div
          className="grid max-w-md grid-cols-2 gap-3"
          role="radiogroup"
          aria-label={t('appearanceLab.layouts.cockpit')}
        >
          {COCKPIT_LAYOUTS.map((id) => (
            <Tile
              key={id}
              ringId="cockpit"
              on={cockpit === id}
              onPick={() => setCockpit(id)}
              label={t(COCKPIT_NAME[id])}
            >
              <span className="block h-20 overflow-hidden rounded-xl border border-border bg-muted/50">
                <CockpitThumb layout={id} />
              </span>
            </Tile>
          ))}
        </div>
      </Group>
      <div className="grid gap-5 sm:grid-cols-3">
        <Group title={t('appearanceLab.layouts.landing')}>
          <Choices<HomeMode>
            id="landing"
            label={t('appearanceLab.layouts.landing')}
            value={homeMode}
            options={[
              { value: 'scene', label: t('appearanceLab.layouts.landingScene') },
              { value: 'classic', label: t('appearanceLab.layouts.landingClassic') },
            ]}
            onPick={setHomeMode}
          />
        </Group>
        <Group title={t('appearanceLab.layouts.core')}>
          <Choices<CoreMode>
            id="core"
            label={t('appearanceLab.layouts.core')}
            value={mode3d}
            options={[
              { value: 'S', label: t('appearanceLab.layouts.coreS') },
              { value: 'A', label: t('appearanceLab.layouts.coreA') },
              { value: 'B', label: t('appearanceLab.layouts.coreB') },
            ]}
            onPick={setMode3d}
          />
        </Group>
        <Group title={t('appearanceLab.layouts.scope')}>
          <Choices<CoreScope>
            id="scope"
            label={t('appearanceLab.layouts.scope')}
            value={scope}
            options={[
              { value: 'cycle', label: t('settings.appearance.scopeCycle') },
              { value: 'all', label: t('settings.appearance.scopeAll') },
            ]}
            onPick={setScope}
          />
        </Group>
      </div>
    </div>
  );
}
