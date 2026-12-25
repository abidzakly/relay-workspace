import {
  extractFigmaMentions,
  numberedLabel,
  parseFigmaUrl,
  slugLabel,
  uniqueLabel,
  type SessionFigmaLink,
} from '@relay/shared';
import { ActionError } from '../actionError';
import type { AttachmentRecord } from '../cockpit/attachmentStore';
import { attachmentGroup } from '../cockpit/attachmentFiles';
import type { WsRef } from '../cockpit/host';
import { extractLinks } from '../cockpit/linkContext';
import type { SessionFigmaLinks } from '../cockpit/sessionFigma';
import type { FigmaService } from './figmaService';

/** Nodes one message may bring (a fix of several findings brings each one's). */
const MESSAGE_NODES_MAX = 12;

/** Largest spec file handed to an agent. */
export const FIGMA_SPEC_MAX_BYTES = 5_000_000;

/** What the agent is told every time Figma comes up: the bridge is the only way in. */
export const FIGMA_BRIDGE_ONLY = `Read Figma only through the Figma MCP bridge (mcp__figma_bridge__* tools: get_node, get_design_context, get_screenshot…). Never another Figma MCP server, the Figma REST API, or a Figma skill.`;

export interface FigmaNodeFiles {
  spec: string;
  image: string | null;
}

type SaveAttachment = (name: string, dataBase64: string) => Promise<{ path: string }>;

/**
 * Reads one node live through the bridge and saves its spec (JSON) and render (PNG) for the agent. The spec must come
 * back: a down bridge, a file without the plugin, or a spec over 5 MB throws. A node Figma cannot render keeps
 * `image` null.
 */
export async function saveFigmaNode(
  figma: FigmaService,
  save: SaveAttachment,
  t: { fileKey: string; nodeId: string },
): Promise<FigmaNodeFiles> {
  const spec = await figma.nodeSpec(t.fileKey, t.nodeId);
  const json = JSON.stringify(spec, null, 1);
  if (json.length > FIGMA_SPEC_MAX_BYTES) {
    throw new ActionError(
      422,
      'figma_spec_too_big',
      `Figma node ${t.nodeId}: its spec is ${Math.round(json.length / 1e6)} MB, over the 5 MB limit. Link a smaller frame.`,
    );
  }
  const id = t.nodeId.replace(':', '-');
  const specPath = (await save(`figma-${id}.json`, Buffer.from(json).toString('base64'))).path;
  const png = await figma.image(t.fileKey, t.nodeId, { force: true }).catch(() => null);
  const image = png ? (await save(`figma-${id}.png`, png.toString('base64'))).path : null;
  return { spec: specPath, image };
}

/**
 * Makes a label for a node without AI: its Figma name (through the bridge), slugified; `figma-<n>` when it has no
 * usable name or the bridge cannot answer.
 */
export async function autoLabel(
  figma: FigmaService,
  t: { fileKey: string; nodeId: string },
  taken: readonly string[],
): Promise<string> {
  const name = await figma.nodeName(t.fileKey, t.nodeId).catch(() => null);
  const slug = name ? slugLabel(name) : '';
  return slug ? uniqueLabel(slug, taken) : numberedLabel(taken);
}

/** One line per node for a prompt: `@figma:<label>` = file, node, link, saved files. */
export function figmaNodeLines(
  nodes: readonly { link: SessionFigmaLink; files: FigmaNodeFiles | null }[],
): string {
  return nodes
    .map(({ link, files }) => {
      const saved = files
        ? `; spec: ${files.spec}${files.image ? `; image: ${files.image}` : ''}`
        : '';
      return `- @figma:${link.label} = Figma file ${link.fileKey}, node ${link.nodeId} (${link.url})${saved}`;
    })
    .join('\n');
}

/**
 * Figma in a chat message or an answer of a cockpit session: each `@figma:<label>` the session knows, and each Figma
 * node link pasted in, is read live through the bridge, saved next to the workspace, and listed in a note after the
 * text. A pasted link the session did not know gets a label (its Figma name), so it can be mentioned from then on.
 * Nothing goes out when the bridge or the file is not there, or a label is unknown.
 */
export class FigmaRefs {
  constructor(
    private readonly d: {
      figma: FigmaService;
      links: SessionFigmaLinks;
      saveAttachment: (
        ref: WsRef,
        group: string,
        name: string,
        dataBase64: string,
      ) => Promise<{ path: string }>;
      ref: (workspaceId: string) => WsRef;
      onAttachments?: (a: AttachmentRecord) => void;
      now?: () => number;
    },
  ) {}

  /** The note for `texts` (empty when they hold no Figma). Throws an `ActionError` to refuse the message. */
  async note(sessionId: string, workspaceId: string, texts: readonly string[]): Promise<string> {
    const all = texts.join('\n');
    const mentions = extractFigmaMentions(all);
    const pasted = extractLinks(all, 50)
      .map((url) => ({ url, p: parseFigmaUrl(url) }))
      .filter((x): x is { url: string; p: { fileKey: string; nodeId: string } } => !!x.p?.nodeId);
    if (mentions.length === 0 && pasted.length === 0) return '';

    let known = this.d.links.get(sessionId);
    const unknown = mentions.filter((l) => !known.some((k) => k.label === l));
    if (unknown.length > 0) {
      const have = known.map((k) => `@figma:${k.label}`).join(', ') || 'none';
      throw new ActionError(
        422,
        'figma_label_unknown',
        `This session has no Figma link labelled ${unknown.map((l) => `@figma:${l}`).join(', ')}. Labels it knows: ${have}.`,
      );
    }
    // Every file must be open with the plugin before anything is read or labelled.
    await this.d.figma.requireOpen([
      ...new Set([
        ...pasted.map((x) => x.p.fileKey),
        ...known.filter((k) => mentions.includes(k.label)).map((k) => k.fileKey),
      ]),
    ]);
    const fresh = pasted.filter(
      (x) => !known.some((k) => k.fileKey === x.p.fileKey && k.nodeId === x.p.nodeId),
    );
    if (fresh.length > 0) {
      const add = [];
      const taken = known.map((k) => k.label);
      for (const x of fresh) {
        const label = await autoLabel(this.d.figma, x.p, taken);
        taken.push(label);
        add.push({ url: x.url, label, auto: true });
      }
      this.d.links.add(sessionId, add);
      known = this.d.links.get(sessionId);
    }
    const picked = known.filter(
      (k) =>
        mentions.includes(k.label) ||
        pasted.some((x) => x.p.fileKey === k.fileKey && x.p.nodeId === k.nodeId),
    );
    if (picked.length > MESSAGE_NODES_MAX) {
      throw new ActionError(
        422,
        'figma_too_many',
        `One message may bring at most ${MESSAGE_NODES_MAX} Figma nodes.`,
      );
    }

    const ref = this.d.ref(workspaceId);
    const group = attachmentGroup(`${sessionId}:figma`, (this.d.now ?? Date.now)());
    const nodes = [];
    for (const link of picked) {
      const files = await saveFigmaNode(
        this.d.figma,
        (n, b) => this.d.saveAttachment(ref, group, n, b),
        link,
      );
      nodes.push({ link, files });
    }
    this.d.onAttachments?.({ group, workspaceId, kind: 'session', refId: sessionId });
    const added = fresh.length
      ? `\nLinks I pasted got these labels, so I may mention them later: ${known
          .filter((k) => fresh.some((x) => x.p.fileKey === k.fileKey && x.p.nodeId === k.nodeId))
          .map((k) => `@figma:${k.label}`)
          .join(', ')}.`
      : '';
    return `Figma nodes I referenced (written as @figma:<label> or pasted as a link), read live just now through the Figma MCP bridge. Take sizes, spacing, colours and typography from the spec files, not from the images:\n${figmaNodeLines(nodes)}${added}\n${FIGMA_BRIDGE_ONLY}`;
  }
}
