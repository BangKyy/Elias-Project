'use client';

import { useEffect, useId, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { CaretRight, DotsThreeOutline } from '@phosphor-icons/react';
import type { Verdict } from '@/lib/insights/types';
import { createClient } from '@/lib/supabase/client';
import TrendLabels from './TrendLabels';

export type ChatThreadSummary = {
  id: string;
  title: string;
  verdict: Verdict | null;
  /** Source and category, shown as tags like a Beranda card's */
  tags: string[];
  /** "Pesan terakhir 19 menit yang lalu" */
  lastActivity: string;
  lastAt: string;
  pinned: boolean;
};

// Full-width rows (12px across, 6px down) inside the menu's 8px padding, which the hover fill covers
const menuItem =
  'flex w-full items-center rounded-[4px] px-3 py-1.5 text-left text-sm whitespace-nowrap transition-colors outline-none disabled:opacity-50';
// Sematkan, Lepas sematan, Batal: a light black fill; Hapus and Ya, hapus: a light red one
const neutralItem = `${menuItem} text-txt-black hover:bg-txt-black/5 focus-visible:bg-txt-black/5`;
const dangerItem = `${menuItem} text-error hover:bg-error/10 focus-visible:bg-error/10`;

/**
 * One conversation on /chat, shaped like a Beranda card: verdict tab and
 * tags on the top edge, the card's claim, when it was last active, and
 * "Diskusikan Topiknya" into the thread. The menu pins it to the top of the
 * list or deletes it with its messages, after a confirm step.
 */
export default function ChatThreadCard({ thread, canPin }: { thread: ChatThreadSummary; canPin: boolean }) {
  const router = useRouter();
  const menuId = useId();
  const root = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Closes on a click outside or Escape
  useEffect(() => {
    if (!open) return;
    const close = (event: MouseEvent | KeyboardEvent) => {
      if (event instanceof KeyboardEvent ? event.key === 'Escape' : !root.current?.contains(event.target as Node)) {
        setOpen(false);
        setConfirming(false);
      }
    };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', close);
    return () => {
      document.removeEventListener('mousedown', close);
      document.removeEventListener('keydown', close);
    };
  }, [open]);

  async function togglePin() {
    setBusy(true);
    setError(null);
    const { error: failed } = await createClient()
      .from('chat_threads')
      .update({ pinned_at: thread.pinned ? null : new Date().toISOString() })
      .eq('id', thread.id);
    setBusy(false);
    if (failed) {
      setError(thread.pinned ? 'Sematan gagal dilepas. Coba lagi.' : 'Percakapan gagal disematkan. Coba lagi.');
      return;
    }
    setOpen(false);
    router.refresh();
  }

  async function remove() {
    setBusy(true);
    setError(null);
    const { error: failed } = await createClient().from('chat_threads').delete().eq('id', thread.id);
    setBusy(false);
    if (failed) {
      setError('Percakapan gagal dihapus. Coba lagi.');
      return;
    }
    setOpen(false);
    router.refresh();
  }

  return (
    <article className="relative flex flex-col gap-6 rounded-xl bg-bg-white px-8 pt-[72px] pb-8 shadow-card">
      <div className="absolute top-5 right-8 -left-2 flex items-start justify-between gap-2.5">
        <TrendLabels verdict={thread.verdict} tags={thread.tags} />

        <div ref={root} className="relative shrink-0">
          <button
            type="button"
            aria-label="Opsi percakapan"
            aria-haspopup="menu"
            aria-expanded={open}
            aria-controls={menuId}
            onClick={() => {
              setOpen((value) => !value);
              setConfirming(false);
              setError(null);
            }}
            className="flex items-center justify-center rounded-[4px] border border-primary p-2 text-primary transition-colors hover:bg-primary-tint"
          >
            <DotsThreeOutline size={16} weight="fill" aria-hidden />
          </button>
          {open && (
            <div
              id={menuId}
              role="menu"
              className="absolute top-[42px] right-0 z-10 flex min-w-max flex-col items-start rounded-[6px] bg-bg-white p-2 shadow-[0_1px_3px_0_rgb(12_11_16/0.1),0_1px_2px_0_rgb(12_11_16/0.06)]"
            >
              {confirming ? (
                <>
                  <p className="px-3 pb-2 text-sm text-gray-600">Hapus percakapan ini beserta semua pesannya?</p>
                  <button type="button" role="menuitem" disabled={busy} onClick={remove} className={`${dangerItem} font-semibold`}>
                    {busy ? 'Menghapus…' : 'Ya, hapus'}
                  </button>
                  <button type="button" role="menuitem" disabled={busy} onClick={() => setConfirming(false)} className={neutralItem}>
                    Batal
                  </button>
                </>
              ) : (
                <>
                  {canPin && (
                    <button type="button" role="menuitem" disabled={busy} onClick={togglePin} className={neutralItem}>
                      {thread.pinned ? 'Lepas sematan' : 'Sematkan'}
                    </button>
                  )}
                  <button type="button" role="menuitem" disabled={busy} onClick={() => setConfirming(true)} className={dangerItem}>
                    Hapus
                  </button>
                </>
              )}
              {error && (
                <p role="alert" className="px-3 pt-2 text-xs text-error">
                  {error}
                </p>
              )}
            </div>
          )}
        </div>
      </div>

      <h2 className="text-2xl font-semibold text-txt-black">{thread.title}</h2>

      <div className="flex items-center gap-2.5">
        <p className="min-w-0 flex-1 text-xs text-disabled-content">
          <time dateTime={thread.lastAt}>{thread.lastActivity}</time>
          {thread.pinned && <span className="sr-only">, disematkan</span>}
        </p>
        <Link
          href={`/chat/${thread.id}`}
          className="flex shrink-0 items-center gap-2 rounded-[4px] bg-primary px-3 py-2 text-xs font-semibold text-bg-white transition-colors hover:bg-ember"
        >
          Diskusikan Topiknya
          <CaretRight size={16} aria-hidden />
        </Link>
      </div>
    </article>
  );
}
