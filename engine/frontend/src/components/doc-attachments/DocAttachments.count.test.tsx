/* Experience walk W4-8: a production order's "Photos & documents" read "(6, 5 photos)", which nobody could parse. It
   now reads "6 files (5 photos, 1 video)", and one kind alone reads as itself. */
import { render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { describe, expect, test, vi } from 'vitest';
import type { DocFile } from './docAttachmentsApi';

const { files } = vi.hoisted(() => ({ files: [] as DocFile[] }));
vi.mock('../../vendor/scm/components/ConfirmDialog', () => ({ useConfirm: () => async () => true }));
vi.mock('./docAttachmentsApi', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./docAttachmentsApi')>()),
  listDocFiles: async () => ({ ready: true, files, lines: [] }),
}));

import { DocAttachments } from './DocAttachments';
import { fileCountWords } from './docAttachmentsApi';

const file = (kind: DocFile['kind'], i: number): DocFile => ({
  id: `f${i}`, name: `site${i}.${kind === 'video' ? 'mp4' : kind === 'image' ? 'jpg' : 'pdf'}`, mime: '', kind, size: 1, caption: '',
  source: 'upload', by: null, at: '2026-12-20T00:00:00Z', lineId: null, readOnly: false,
});

describe('the count beside Photos & documents', () => {
  test('mixed kinds: the files, then what they are', () => {
    expect(fileCountWords([...[0, 1, 2, 3, 4].map((i) => file('image', i)), file('video', 5)])).toBe('6 files (5 photos, 1 video)');
    expect(fileCountWords([file('image', 0), file('pdf', 1), file('file', 2)])).toBe('3 files (1 photo, 2 documents)');
  });

  test('one kind alone reads as itself', () => {
    expect(fileCountWords([file('image', 0)])).toBe('1 photo');
    expect(fileCountWords([file('image', 0), file('image', 1)])).toBe('2 photos');
    expect(fileCountWords([file('video', 0), file('video', 1)])).toBe('2 videos');
    expect(fileCountWords([file('pdf', 0)])).toBe('1 document');
    expect(fileCountWords([])).toBe('');
  });

  test('the panel heading shows it', async () => {
    files.splice(0, files.length, ...[0, 1, 2, 3, 4].map((i) => file('image', i)), file('video', 5));
    render(<QueryClientProvider client={new QueryClient()}><DocAttachments docType="production_order" docId="po-1" canEdit={false} /></QueryClientProvider>);
    expect(await screen.findByText('6 files (5 photos, 1 video)')).toBeTruthy();
    expect(screen.queryByText('(6, 5 photos)')).toBeNull();
  });
});
