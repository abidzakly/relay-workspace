import { useEffect } from 'react';
import { bezelOf, lensPixels, type LensSize } from './lens';

const SVG_NS = 'http://www.w3.org/2000/svg';
/** Lens filters kept around for sizes no surface uses any more, before the unused ones are dropped. */
const KEEP = 48;
/** The largest map drawn, in pixels: bigger surfaces get a smaller map that the filter stretches back over them. */
export const MAX_MAP_PX = 250_000;
/** Above this area the rim is mostly off screen and the map not worth its memory: those surfaces get the pane only. */
const MAX_LENS_AREA = 1600 * 1000;

/** Every glass surface in the app (the island and toasts included). */
export const LIQUID_SURFACES = '.glass';

/** The map's own size for a surface: the same shape, scaled down (never up) to fit `MAX_MAP_PX`. */
export function mapScale(w: number, h: number): number {
  return Math.min(1, Math.sqrt(MAX_MAP_PX / (w * h)));
}

/**
 * Gives every glass surface its own lens (Chromium only): watches surfaces come, go and change size, builds
 * one SVG displacement filter per size and corner radius, and points the surface's `--lg-lens` at it.
 */
export function useLenses(on: boolean) {
  useEffect(() => {
    if (!on) return;
    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('width', '0');
    svg.setAttribute('height', '0');
    svg.style.cssText = 'position:absolute;width:0;height:0;pointer-events:none';
    document.body.appendChild(svg);

    const filters = new Map<string, SVGFilterElement>();
    const keyOf = new Map<HTMLElement, string>();
    const canvas = document.createElement('canvas');
    let seq = 0;

    const filterFor = (size: LensSize): string => {
      const key = `${size.w}x${size.h}r${size.r}`;
      const known = filters.get(key);
      if (known) return known.id;
      const { bezel, shift } = bezelOf(size);
      const k = mapScale(size.w, size.h);
      const map = {
        w: Math.max(8, Math.round(size.w * k)),
        h: Math.max(8, Math.round(size.h * k)),
        r: Math.round(size.r * k),
      };
      canvas.width = map.w;
      canvas.height = map.h;
      const ctx = canvas.getContext('2d');
      if (!ctx) return '';
      ctx.putImageData(new ImageData(lensPixels(map, bezel * k), map.w, map.h), 0, 0);

      const filter = document.createElementNS(SVG_NS, 'filter');
      filter.id = `relay-lens-${++seq}`;
      for (const [k, v] of Object.entries({
        filterUnits: 'userSpaceOnUse',
        primitiveUnits: 'userSpaceOnUse',
        x: '0',
        y: '0',
        width: String(size.w),
        height: String(size.h),
        'color-interpolation-filters': 'sRGB',
      }))
        filter.setAttribute(k, v);
      const image = document.createElementNS(SVG_NS, 'feImage');
      for (const [k, v] of Object.entries({
        href: canvas.toDataURL('image/png'),
        x: '0',
        y: '0',
        width: String(size.w),
        height: String(size.h),
        preserveAspectRatio: 'none',
        result: 'map',
      }))
        image.setAttribute(k, v);
      const shiftEl = document.createElementNS(SVG_NS, 'feDisplacementMap');
      for (const [k, v] of Object.entries({
        in: 'SourceGraphic',
        in2: 'map',
        scale: String(shift * 2),
        xChannelSelector: 'R',
        yChannelSelector: 'G',
      }))
        shiftEl.setAttribute(k, v);
      filter.append(image, shiftEl);
      svg.appendChild(filter);
      filters.set(key, filter);
      prune();
      return filter.id;
    };

    const prune = () => {
      if (filters.size <= KEEP) return;
      const used = new Set(keyOf.values());
      for (const [key, f] of filters) {
        if (used.has(key)) continue;
        f.remove();
        filters.delete(key);
      }
    };

    const fit = (el: HTMLElement) => {
      const w = Math.round(el.offsetWidth);
      const h = Math.round(el.offsetHeight);
      if (w < 8 || h < 8) return;
      if (w * h > MAX_LENS_AREA) {
        if (keyOf.get(el) !== 'none') el.style.removeProperty('--lg-lens');
        keyOf.set(el, 'none');
        return;
      }
      const radius = parseFloat(getComputedStyle(el).borderTopLeftRadius) || 0;
      const size = { w, h, r: Math.round(Math.min(radius, w / 2, h / 2)) };
      const key = `${size.w}x${size.h}r${size.r}`;
      if (keyOf.get(el) === key) return;
      const id = filterFor(size);
      if (!id) return;
      keyOf.set(el, key);
      el.style.setProperty('--lg-lens', `url(#${id})`);
    };

    // Sizes settle once per frame; a morphing island asks for a new lens only when its box really changes.
    const pending = new Set<HTMLElement>();
    let raf = 0;
    const flush = () => {
      raf = 0;
      for (const el of pending) if (el.isConnected) fit(el);
      pending.clear();
    };
    const queue = (el: HTMLElement) => {
      pending.add(el);
      if (!raf) raf = requestAnimationFrame(flush);
    };

    const sizes = new ResizeObserver((entries) => {
      for (const e of entries) queue(e.target as HTMLElement);
    });
    const scan = () => {
      const now = new Set(document.querySelectorAll<HTMLElement>(LIQUID_SURFACES));
      for (const el of keyOf.keys()) {
        if (now.has(el)) continue;
        sizes.unobserve(el);
        keyOf.delete(el);
        el.style.removeProperty('--lg-lens');
      }
      for (const el of now) {
        if (keyOf.has(el) || pending.has(el)) continue;
        sizes.observe(el);
        queue(el);
      }
    };
    let scanRaf = 0;
    const tree = new MutationObserver(() => {
      if (!scanRaf)
        scanRaf = requestAnimationFrame(() => {
          scanRaf = 0;
          scan();
        });
    });
    tree.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['class'],
    });
    scan();

    return () => {
      tree.disconnect();
      sizes.disconnect();
      cancelAnimationFrame(raf);
      cancelAnimationFrame(scanRaf);
      for (const el of keyOf.keys()) el.style.removeProperty('--lg-lens');
      svg.remove();
    };
  }, [on]);
}
