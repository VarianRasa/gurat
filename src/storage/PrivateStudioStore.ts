import type { CameraProjection, CameraState } from '../engine/core/types';

export type RevisionStatus = 'open' | 'in-progress' | 'done';
export type RevisionPriority = 'low' | 'medium' | 'high';

export type RevisionTarget =
  | {
      kind: 'canvas-layer';
      canvasId: string;
      layerId: string;
      camera?: CameraState;
    }
  | {
      kind: 'bookmark';
      bookmarkId: string;
    }
  | {
      kind: 'frame';
      frameIndex: number;
      shotId?: string;
      camera?: CameraState;
    }
  | {
      kind: 'fill-material';
      fillId: string;
      swatchId?: string;
      camera?: CameraState;
    };

export interface RevisionNote {
  id: string;
  projectId: string;
  title: string;
  status: RevisionStatus;
  priority: RevisionPriority;
  dueDate?: string;
  tags: string[];
  client?: string;
  notes?: string;
  thumbnailDataUrl?: string | null;
  cameraProjection: CameraProjection;
  target: RevisionTarget;
  createdAt: number;
  updatedAt: number;
}

export type MaterialZone = 'floor' | 'wall' | 'furniture' | 'other';
export type MaterialDecisionStatus = 'candidate' | 'approved' | 'rejected';

export interface MaterialDecisionCard {
  id: string;
  projectId: string;
  zone: MaterialZone;
  name: string;
  status: MaterialDecisionStatus;
  swatchId?: string;
  fillIds: string[];
  swatchImageDataUrl?: string;
  contextPhotoDataUrl?: string;
  reason: string;
  sourceUrl?: string;
  price?: number;
  priceUnit?: string;
  priceDate?: string;
  updatedAt: number;
}

export type StudioBlockType =
  | 'text'
  | 'checklist'
  | 'image'
  | 'pdf'
  | 'link'
  | 'callout'
  | 'toggle'
  | 'code';

export interface StudioPageBlock {
  id: string;
  type: StudioBlockType;
  content: string;
  title?: string;
  checked?: boolean;
  url?: string;
  dataUrl?: string;
  collapsed?: boolean;
}

export type StudioPageTemplateKind = 'commission' | 'interior' | 'storyboard' | 'custom';

export interface StudioWorkspacePage {
  id: string;
  projectId: string;
  parentId: string | null;
  title: string;
  templateKind?: StudioPageTemplateKind;
  blocks: StudioPageBlock[];
  updatedAt: number;
}

export interface PrivateProjectWorkspace {
  projectId: string;
  clientName?: string;
  projectTags?: string[];
  revisions: RevisionNote[];
  materialCards: MaterialDecisionCard[];
  pages: StudioWorkspacePage[];
  updatedAt: number;
}

export function createEmptyPrivateWorkspace(projectId: string): PrivateProjectWorkspace {
  return {
    projectId,
    revisions: [],
    materialCards: [],
    pages: [],
    updatedAt: Date.now(),
  };
}

function makeId(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}-${crypto.randomUUID().slice(0, 8)}`;
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

export function createTemplatePagesForProject(
  projectId: string,
  templateKind: StudioPageTemplateKind,
): StudioWorkspacePage[] {
  const now = Date.now();
  if (templateKind === 'interior') {
    const briefId = makeId('page');
    return [
      {
        id: briefId,
        projectId,
        parentId: null,
        title: 'Brief & Ruang 4x6 m',
        templateKind,
        updatedAt: now,
        blocks: [
          {
            id: makeId('blk'),
            type: 'callout',
            title: 'Sasaran Proyek',
            content: 'Renovasi ruang usaha 4 x 6 m: denah terukur, dua alternatif material lantai, penataan meja, dan presentasi 3D.',
          },
          { id: makeId('blk'), type: 'checklist', content: 'Kalibrasi denah (4 m x 6 m)', checked: false },
          { id: makeId('blk'), type: 'checklist', content: 'Bandingkan alternatif lantai A (Kayu) vs B (Ubin)', checked: false },
          { id: makeId('blk'), type: 'checklist', content: 'Ekspor lembar PDF 1:50 dan perspektif', checked: false },
        ],
      },
      {
        id: makeId('page'),
        projectId,
        parentId: briefId,
        title: 'Notulen & Keputusan Material',
        templateKind,
        updatedAt: now,
        blocks: [
          {
            id: makeId('blk'),
            type: 'toggle',
            title: 'Catatan rapat awal',
            content: 'Prioritaskan pencahayaan hangat dan jalur gerak pelanggan minimal 90 cm.',
            collapsed: false,
          },
        ],
      },
    ];
  }

  if (templateKind === 'storyboard') {
    const rootId = makeId('page');
    return [
      {
        id: rootId,
        projectId,
        parentId: null,
        title: 'Storyboard & Daftar Shot',
        templateKind,
        updatedAt: now,
        blocks: [
          {
            id: makeId('blk'),
            type: 'callout',
            title: 'Spesifikasi Animatik',
            content: 'Target 12 fps, total 5 detik (60 eksposur), dua shot utama dengan transisi kamera.',
          },
          { id: makeId('blk'), type: 'checklist', content: 'Kunci 2 bookmark kamera utama', checked: false },
          { id: makeId('blk'), type: 'checklist', content: 'Pasang marker audio & hold frame', checked: false },
          { id: makeId('blk'), type: 'checklist', content: 'Ekspor urutan PNG 60 frame atau WebM', checked: false },
        ],
      },
    ];
  }

  const rootId = makeId('page');
  return [
    {
      id: rootId,
      projectId,
      parentId: null,
      title: templateKind === 'commission' ? 'Brief Ilustrasi Pesanan' : 'Catatan Proyek',
      templateKind,
      updatedAt: now,
      blocks: [
        {
          id: makeId('blk'),
          type: 'text',
          content: 'Catat arahan warna, moodboard, revisi klien, dan daftar pengiriman akhir.',
        },
        { id: makeId('blk'), type: 'checklist', content: 'Sketsa garis & komposisi', checked: false },
        { id: makeId('blk'), type: 'checklist', content: 'Bandingkan alternatif warna A/B', checked: false },
        { id: makeId('blk'), type: 'checklist', content: 'Ekspor PNG transparan final', checked: false },
      ],
    },
  ];
}

export function exportWorkspaceToMarkdown(
  projectName: string,
  workspace: PrivateProjectWorkspace,
): string {
  const lines: string[] = [`# ${projectName} - Studio Workspace`];
  if (workspace.clientName) {
    lines.push(`Client: ${workspace.clientName}`);
  }
  lines.push('');

  if (workspace.revisions.length > 0) {
    lines.push('## Revisions & Tasks');
    for (const rev of workspace.revisions) {
      const box = rev.status === 'done' ? '[x]' : '[ ]';
      const due = rev.dueDate ? ` (due ${rev.dueDate})` : '';
      const tags = rev.tags.length > 0 ? ` [${rev.tags.join(', ')}]` : '';
      lines.push(`- ${box} **${rev.title}** (${rev.status}, ${rev.priority})${due}${tags}`);
      if (rev.notes) lines.push(`  - ${rev.notes}`);
    }
    lines.push('');
  }

  if (workspace.materialCards.length > 0) {
    lines.push('## Material Board');
    for (const card of workspace.materialCards) {
      const priceStr =
        typeof card.price === 'number'
          ? ` | ${card.price} ${card.priceUnit ?? ''}`.trim()
          : '';
      lines.push(`- **${card.name}** (${card.zone}, ${card.status}${priceStr})`);
      if (card.reason) lines.push(`  - Reason: ${card.reason}`);
      if (card.sourceUrl) lines.push(`  - Source: ${card.sourceUrl}`);
    }
    lines.push('');
  }

  for (const page of workspace.pages) {
    lines.push(`## ${page.parentId ? '### ' : ''}${page.title}`);
    for (const blk of page.blocks) {
      if (blk.type === 'checklist') {
        lines.push(`- [${blk.checked ? 'x' : ' '}] ${blk.content}`);
      } else if (blk.type === 'code') {
        lines.push('```text');
        lines.push(blk.content);
        lines.push('```');
      } else if (blk.type === 'link') {
        lines.push(`- [${blk.title || blk.url || 'Link'}](${blk.url || ''}) ${blk.content}`);
      } else if (blk.type === 'callout' || blk.type === 'toggle') {
        lines.push(`> **${blk.title || blk.type}**: ${blk.content}`);
      } else {
        lines.push(blk.content);
      }
    }
    lines.push('');
  }

  return lines.join('\n').trim() + '\n';
}

export function exportRevisionsToCsv(revisions: RevisionNote[]): string {
  const escape = (v: string) => `"${v.replace(/"/g, '""')}"`;
  const header = ['id', 'projectId', 'title', 'status', 'priority', 'dueDate', 'client', 'tags', 'targetKind'];
  const rows = revisions.map((r) =>
    [
      r.id,
      r.projectId,
      r.title,
      r.status,
      r.priority,
      r.dueDate ?? '',
      r.client ?? '',
      r.tags.join(';'),
      r.target.kind,
    ]
      .map(escape)
      .join(','),
  );
  return [header.join(','), ...rows].join('\n') + '\n';
}

export function clonePrivateWorkspaceForProject(
  source: PrivateProjectWorkspace,
  newProjectId: string,
): PrivateProjectWorkspace {
  const now = Date.now();
  const pageIdMap = new Map<string, string>();
  for (const p of source.pages) {
    pageIdMap.set(p.id, makeId('page'));
  }
  return {
    projectId: newProjectId,
    clientName: source.clientName,
    projectTags: source.projectTags ? [...source.projectTags] : undefined,
    revisions: source.revisions.map((r) => ({
      ...r,
      id: makeId('rev'),
      projectId: newProjectId,
      tags: [...r.tags],
      target: { ...r.target },
      createdAt: now,
      updatedAt: now,
    })),
    materialCards: source.materialCards.map((c) => ({
      ...c,
      id: makeId('mat'),
      projectId: newProjectId,
      fillIds: [...c.fillIds],
      updatedAt: now,
    })),
    pages: source.pages.map((p) => ({
      ...p,
      id: pageIdMap.get(p.id) ?? makeId('page'),
      projectId: newProjectId,
      parentId: p.parentId ? (pageIdMap.get(p.parentId) ?? null) : null,
      blocks: p.blocks.map((b) => ({ ...b, id: makeId('blk') })),
      updatedAt: now,
    })),
    updatedAt: now,
  };
}
