import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { createDefaultMaterial, createDefaultProject } from '../../src/engine/core/types';
import {
  isBlankDefaultSketch,
  mergeLocalAndCloudProjects,
  type CloudProjectSummary,
} from '../../src/services/cloudProjectsApi';
import type { ProjectSummary } from '../../src/storage/ProjectStore';
import { ProjectGalleryModal } from '../../src/ui/components/ProjectGalleryModal';

describe('Local-first + Private Cloud Sync helpers & Gallery UI', () => {
  it('detects blank default sketches vs real drawings', () => {
    const blank = createDefaultProject('p1', 'Untitled Sketch');
    expect(isBlankDefaultSketch(blank)).toBe(true);

    const renamed = createDefaultProject('p2', 'Hero Concept');
    expect(isBlankDefaultSketch(renamed)).toBe(false);

    const drawn = createDefaultProject('p3', 'Untitled Sketch');
    drawn.strokes.push({
      id: 's1',
      groupId: drawn.activeGroupId,
      guideId: null,
      brushId: '3d-tube',
      material: createDefaultMaterial(),
      size: 0.05,
      points: [{ position: [0, 0, 0], normal: [0, 0, 1], pressure: 1, tilt: [0, 0], t: 0 }],
    });
    expect(isBlankDefaultSketch(drawn)).toBe(false);
  });

  it('merges local and cloud projects without losing offline sketches', () => {
    const local: ProjectSummary[] = [
      { id: 'synced-1', name: 'Synced Scene', updatedAt: 100_000, thumbnailDataUrl: 'data:local1' },
      { id: 'local-newer', name: 'Local Newer', updatedAt: 200_000, thumbnailDataUrl: null },
      { id: 'local-only', name: 'Offline Draft', updatedAt: 150_000, thumbnailDataUrl: null },
      { id: 'cloud-newer', name: 'Old Name', updatedAt: 90_000, thumbnailDataUrl: null },
    ];
    const cloud: CloudProjectSummary[] = [
      {
        id: 'synced-1',
        name: 'Synced Scene',
        schemaVersion: 5,
        strokeCount: 10,
        byteSize: 2048,
        updatedAt: 100_500,
        syncedAt: '2027-01-01T00:00:00Z',
        thumbnailUrl: '/api/projects/synced-1/thumbnail',
      },
      {
        id: 'local-newer',
        name: 'Local Newer',
        schemaVersion: 5,
        strokeCount: 5,
        byteSize: 1024,
        updatedAt: 100_000,
        syncedAt: '2027-01-01T00:00:00Z',
        thumbnailUrl: null,
      },
      {
        id: 'cloud-newer',
        name: 'Updated On iPad',
        schemaVersion: 5,
        strokeCount: 14,
        byteSize: 3000,
        updatedAt: 250_000,
        syncedAt: '2027-01-01T00:00:00Z',
        thumbnailUrl: '/api/projects/cloud-newer/thumbnail',
      },
      {
        id: 'cloud-only',
        name: 'From Desktop',
        schemaVersion: 5,
        strokeCount: 8,
        byteSize: 1800,
        updatedAt: 180_000,
        syncedAt: '2027-01-01T00:00:00Z',
        thumbnailUrl: '/api/projects/cloud-only/thumbnail',
      },
    ];

    const merged = mergeLocalAndCloudProjects(local, cloud, true);
    expect(merged.projects.map((p) => p.id)).toEqual([
      'cloud-newer',
      'local-newer',
      'cloud-only',
      'local-only',
      'synced-1',
    ]);
    expect(merged.syncMap['synced-1']).toBe('synced');
    expect(merged.syncMap['local-newer']).toBe('pending');
    expect(merged.syncMap['local-only']).toBe('pending');
    expect(merged.syncMap['cloud-newer']).toBe('cloud');
    expect(merged.syncMap['cloud-only']).toBe('cloud');
    expect(merged.localToPushIds).toEqual(['local-newer', 'local-only']);
    expect(merged.cloudNewerIds).toEqual(['cloud-newer']);
    expect(merged.cloudOnlyIds).toEqual(['cloud-only']);
  });

  it('shows Sign in to sync for guests and Sync + status badges when cloud sync is active', () => {
    const onOpenAccount = vi.fn();
    const onSyncNow = vi.fn();
    const onExportProject = vi.fn();
    const projects: ProjectSummary[] = [
      { id: 'p1', name: 'Local Sketch', updatedAt: Date.now(), thumbnailDataUrl: null },
      { id: 'p2', name: 'iPad Sketch', updatedAt: Date.now() - 10_000, thumbnailDataUrl: null },
    ];

    const { rerender } = render(
      <ProjectGalleryModal
        open={true}
        projects={projects}
        activeProjectId="p1"
        cloudSyncEnabled={false}
        onOpenAccount={onOpenAccount}
        onExportProject={onExportProject}
        onClose={vi.fn()}
        onNewSketch={vi.fn()}
        onOpenProject={vi.fn()}
        onDuplicateProject={vi.fn()}
        onDeleteProject={vi.fn()}
        onImportFile={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /sign in to sync/i }));
    expect(onOpenAccount).toHaveBeenCalledTimes(1);

    // Header Export .gurat exports active project, per-card button exports chosen project
    fireEvent.click(screen.getByRole('button', { name: /^export \.gurat$/i }));
    expect(onExportProject).toHaveBeenCalledWith('p1');

    fireEvent.click(screen.getByRole('button', { name: /export ipad sketch as \.gurat/i }));
    expect(onExportProject).toHaveBeenCalledWith('p2');

    rerender(
      <ProjectGalleryModal
        open={true}
        projects={projects}
        activeProjectId="p1"
        cloudSyncEnabled={true}
        cloudSyncStatus="synced"
        projectSyncMap={{ p1: 'synced', p2: 'cloud' }}
        onSyncNow={onSyncNow}
        onExportProject={onExportProject}
        onClose={vi.fn()}
        onNewSketch={vi.fn()}
        onOpenProject={vi.fn()}
        onDuplicateProject={vi.fn()}
        onDeleteProject={vi.fn()}
        onImportFile={vi.fn()}
      />,
    );

    expect(screen.getByText(/local-first \+ cloud sync/i)).toBeTruthy();
    expect(screen.getByText('Synced')).toBeTruthy();
    expect(screen.getByText('Cloud')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /sync cloud projects/i }));
    expect(onSyncNow).toHaveBeenCalledTimes(1);
  });
});
