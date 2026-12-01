import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ChatCircleText } from '@phosphor-icons/react/dist/ssr';
import AppShell from '@/components/app/AppShell';
import BerandaBackdrop from '@/components/beranda/BerandaBackdrop';
import ChatThreadCard, { type ChatThreadSummary } from '@/components/chat/ChatThreadCard';
import MotionText from '@/components/motion/MotionText';
import { chatEnabled } from '@/lib/chatFeature';
import type { CardSnapshot } from '@/lib/elias/chat';
import { headerAccount } from '@/lib/headerAccount';
import { createClient } from '@/lib/supabase/server';

export const metadata: Metadata = {
  title: 'Chat — Elias',
};

type ThreadRow = { id: string; card_snapshot: CardSnapshot; last_message_at: string; pinned_at?: string | null };

// Until 20261201090000_chat_thread_pins.sql is applied there is no pinned_at:
// the list still loads, newest first, without "Sematkan"
const PINS_MIGRATION = '20261201090000_chat_thread_pins.sql';
const missingColumn = (error: { code?: string } | null) => error?.code === '42703' || error?.code === 'PGRST204';

const relative = new Intl.RelativeTimeFormat('id-ID', { numeric: 'auto' });
const steps: [Intl.RelativeTimeFormatUnit, number][] = [
  ['minute', 60],
  ['hour', 24],
  ['day', 7],
  ['week', 5],
];

/** "baru saja", "19 menit yang lalu", "kemarin", "2 minggu yang lalu". */
function sinceLabel(timestamp: string, now: number): string {
  let value = Math.max(0, (now - Date.parse(timestamp)) / 60_000);
  if (value < 1) return 'baru saja';
  for (const [unit, size] of steps) {
    if (value < size) return relative.format(-Math.floor(value), unit);
    value /= size;
  }
  return relative.format(-Math.floor(value), 'month');
}

/**
 * The user's conversations with Elias: pinned ones first, then by their last
 * message. A conversation always starts from a card ("Tanya Elias" on
 * Beranda or Arsip), so this page only lists them. Signed-in users only: the
 * proxy sends guests to /login.
 */
export default async function ChatPage() {
  if (!chatEnabled) notFound();
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  // RLS returns only the user's own threads on their own brand
  const read = (columns: string, pinned: boolean) => {
    let query = supabase.from('chat_threads').select(columns);
    if (pinned) query = query.order('pinned_at', { ascending: false, nullsFirst: false });
    return query.order('last_message_at', { ascending: false }).limit(50).returns<ThreadRow[]>();
  };
  let canPin = true;
  let result = await read('id, card_snapshot, last_message_at, pinned_at', true);
  if (missingColumn(result.error)) {
    console.warn(`Chat: threads can't be pinned yet; apply ${PINS_MIGRATION}`);
    canPin = false;
    result = await read('id, card_snapshot, last_message_at', false);
  }
  if (result.error) console.error('Chat: threads could not be read', result.error.message);

  const now = Date.now();
  const threads: ChatThreadSummary[] = (result.data ?? []).map(({ id, card_snapshot: card, last_message_at: lastAt, pinned_at: pinnedAt }) => ({
    id,
    title: card.title,
    verdict: card.verdict,
    tags: [card.source, card.category].filter((label): label is string => Boolean(label)),
    lastActivity: `Pesan terakhir ${sinceLabel(lastAt, now)}`,
    lastAt,
    pinned: Boolean(pinnedAt),
  }));

  return (
    <AppShell userId={user?.id ?? null} account={await headerAccount(supabase, user)} backdrop={<BerandaBackdrop topGlow={false} />}>
      <div data-animate="page-item" className="flex flex-col gap-8 pb-16">
        <section className="flex flex-col gap-[18px]">
          <h1 className="text-display-lg font-bold md:text-display-2xl">
            <MotionText as="span" effect="scramble" delay={0.2} text="Mari Berdiskusi dengan" />{' '}
            <span className="ml-1 inline-block bg-primary px-3 text-txt-white md:ml-2">Elias</span>
          </h1>
          <p className="text-md text-disabled-content md:text-display-sm md:tracking-normal">
            Tanya lanjut soal satu tren: angle, format, copy, atau langkah hari ini. Mulai dari tombol <strong>Tanya Elias</strong> di
            tren mana pun di Beranda atau Arsip. Percakapan terhapus otomatis 30 hari setelah pesan terakhir.
          </p>
        </section>

        {threads.length === 0 ? (
          <div className="flex flex-col items-start gap-4 rounded-xl bg-bg-white p-6 shadow-card md:max-w-xl">
            <ChatCircleText size={32} aria-hidden className="text-primary" />
            <p className="text-lg font-semibold">Belum ada percakapan.</p>
            <p className="text-md text-gray-600">Buka tren yang ingin kamu dalami, lalu pilih Tanya Elias.</p>
            <div className="flex flex-wrap gap-2.5">
              <Link
                href="/"
                className="flex items-center gap-2 rounded-[4px] bg-primary px-3 py-2 text-xs font-semibold text-bg-white transition-colors hover:bg-ember"
              >
                Ke Beranda
              </Link>
              <Link
                href="/arsip"
                className="flex items-center gap-2 rounded-[4px] border border-primary px-3 py-2 text-xs font-medium text-primary transition-colors hover:bg-primary-tint"
              >
                Ke Arsip
              </Link>
            </div>
          </div>
        ) : (
          <ul aria-label="Percakapan" className="grid grid-cols-1 items-start gap-[50px] md:grid-cols-2">
            {threads.map((thread) => (
              <li key={thread.id}>
                <ChatThreadCard thread={thread} canPin={canPin} />
              </li>
            ))}
          </ul>
        )}
      </div>
    </AppShell>
  );
}
