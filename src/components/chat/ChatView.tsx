'use client';

import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type FormEvent } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowLeft, ArrowUpRight, Check, CircleNotch, Copy } from '@phosphor-icons/react';
import type { ChatResponse } from '@/app/api/chat/route';
import { useArchive } from '@/lib/archive';
import type { ChatFeedbackReason, ChatMessage, ChatRating } from '@/lib/chatFeature';
import type { Verdict } from '@/lib/insights/types';
import { createClient } from '@/lib/supabase/client';
import { FormMessage, type FormStatus } from '../auth/fields';
import ReplyActions from './ReplyActions';
import ReplyText from './ReplyText';
import { useCopy } from './useCopy';

const MESSAGE_MAX = 1000;
// The prompt box grows with its text up to this height (px), then scrolls
const PROMPT_MAX_HEIGHT = 192;
// Taller than one 24px line plus its 12px padding: the text has wrapped
const ONE_LINE = 48;
// The character count shows once a message gets near the limit
const COUNT_FROM = 800;

// Starting points for an empty conversation; a tap fills the box, nothing is sent yet
const suggestions = [
  'Angle apa yang paling cocok untuk brand kami?',
  'Format apa yang sebaiknya kami pakai hari ini?',
  'Apa risikonya kalau kami ikut tren ini?',
];

const outlineButton =
  'flex items-center justify-center gap-2 rounded-[4px] border border-primary px-3 py-2 text-xs font-medium text-primary transition-colors hover:bg-primary-tint';

// Bubbles (Figma 545:18534/18535): the reader's on the right in white, Elias's on the left in black,
// each with its corner towards its speaker squared
const userBubble =
  'rounded-t-2xl rounded-bl-2xl border border-hairline bg-bg-white p-4 text-right text-md break-words whitespace-pre-line text-txt-black shadow-[0_4px_4px_rgb(12_11_16/0.1),0_2px_2px_rgb(12_11_16/0.06)]';
const eliasBubble = 'flex w-full max-w-[500px] flex-col gap-4 self-start rounded-t-2xl rounded-br-2xl bg-txt-black p-4 text-txt-white';

// Column of the conversation (Figma 540:16268): 720px, centred
const column = 'mx-auto w-full max-w-[720px]';

// The prompt box stays at the bottom of the screen everywhere. From tablet up the back link and the
// card also stay pinned and, once the conversation scrolls, widen to the page's full width (Figma
// 560:20170, 560:20197 "Scroll Trigger") while the header slides away, so they take the top of the
// screen (globals.css, html[data-chat-scrolled]). Each sits on a full-width fade of the page colour,
// so the messages pass behind it without the band's edges showing over the backdrop (AppShell clips
// the band's overflow past the scrollbar)
// The bands let the pointer through to the messages behind them; only the card and the prompt box
// themselves catch it, so text scrolled under a fade can still be selected
const stickyHead =
  'pointer-events-none md:sticky md:z-[5] md:-mt-4 md:pt-4 md:pb-6 md:transition-[top] md:duration-300 md:ease-out md:before:pointer-events-none md:before:absolute md:before:inset-y-0 md:before:left-1/2 md:before:-z-10 md:before:w-screen md:before:-translate-x-1/2 md:before:bg-[linear-gradient(to_bottom,var(--color-bg-white)_85%,transparent)]';
const stickyPrompt =
  'pointer-events-none sticky bottom-0 z-[5] pt-6 pb-5 before:pointer-events-none before:absolute before:inset-y-0 before:left-1/2 before:-z-10 before:w-screen before:-translate-x-1/2 before:bg-[linear-gradient(to_top,var(--color-bg-white)_80%,transparent)]';

const noop = () => () => {};

/** Device storage only exists after hydration; until then the Arsip is unknown, not empty. */
function useHydrated() {
  return useSyncExternalStore(
    noop,
    () => true,
    () => false,
  );
}

/** Whether the element has scrolled up behind the sticky header, whatever its height at this breakpoint. */
function useScrolledPastHeader() {
  const ref = useRef<HTMLDivElement>(null);
  const [past, setPast] = useState(false);
  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    const offset = Math.round(document.querySelector('header')?.getBoundingClientRect().height ?? 80);
    const observer = new IntersectionObserver(([entry]) => setPast(!entry.isIntersecting && entry.boundingClientRect.top < offset), {
      rootMargin: `-${offset}px 0px 0px 0px`,
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  return [ref, past] as const;
}

/**
 * The reader's message (Figma 545:18535). On hover a copy button shows under it, right-aligned
 * (548:18881); it sits in the gap to the next message, so nothing moves. Always shown without hover.
 */
function UserMessage({ content }: { content: string }) {
  const { copied, copy } = useCopy(content);
  return (
    // Mobile: pinned under the 72px header while Elias's reply to it scrolls by, until its group ends
    // and the next question takes over; a strip of page colour above hides what passes behind
    <div className="group relative w-full max-w-[500px] self-end max-md:sticky max-md:top-[84px] max-md:z-[4] max-md:before:absolute max-md:before:inset-x-0 max-md:before:-top-3 max-md:before:h-3 max-md:before:bg-bg-white">
      <div className={userBubble}>{content}</div>
      <button
        type="button"
        onClick={copy}
        aria-label={copied === 'done' ? 'Pesan tersalin' : 'Salin pesan'}
        title={copied === 'done' ? 'Tersalin' : 'Salin pesan'}
        className={`absolute top-full right-0 -mr-1 mt-1.5 rounded-[4px] p-1 transition-[opacity,color] duration-150 group-hover:opacity-100 focus-visible:opacity-100 [@media(hover:none)]:opacity-100 ${
          copied ? 'opacity-100' : 'opacity-0'
        } ${copied === 'done' ? 'text-primary' : 'text-txt-black hover:text-primary'} max-md:bg-bg-white`}
      >
        {copied === 'done' ? <Check size={18} weight="bold" aria-hidden /> : <Copy size={18} aria-hidden />}
      </button>
      <span aria-live="polite" className="sr-only">
        {copied === 'done' ? 'Tersalin' : copied === 'failed' ? 'Gagal menyalin, salin manual.' : ''}
      </span>
    </div>
  );
}

/** What the page knows about the card; null when only the browser's Arsip has it. */
export type ChatCard = {
  title: string;
  verdict: Verdict | null;
};

type ChatViewProps = {
  /** The saved conversation, or null for a new one on `insightId` */
  threadId: string | null;
  insightId: string | null;
  card: ChatCard | null;
  initialMessages: ChatMessage[];
  /** The user's messages allowed per conversation (ELIAS_CHAT_THREAD_LIMIT) */
  threadLimit: number;
};

/**
 * One conversation with Elias about one card (MVP 7). The first message opens
 * the thread on the server, then the page moves to its address. A card no
 * longer on Beranda comes from this device's Arsip and is sent along with the
 * first message. The prompt box stays at the bottom of the screen; from
 * tablet up the back link and the card stay under the header too, widening
 * to the page's full width once the conversation scrolls.
 */
export default function ChatView({ threadId, insightId, card, initialMessages, threadLimit }: ChatViewProps) {
  const router = useRouter();
  const { items } = useArchive();
  const hydrated = useHydrated();
  const [messages, setMessages] = useState(initialMessages);
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [status, setStatus] = useState<FormStatus>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const promptRef = useRef<HTMLTextAreaElement>(null);
  // Two lines or more: the text gets the whole width and the button moves under it (Figma 569:24430)
  const [stacked, setStacked] = useState(false);

  // The box grows with its text, and stacks once the text wraps. It only goes back to one row
  // when emptied: otherwise text that fits the wider stacked box would flip between the two
  useLayoutEffect(() => {
    const box = promptRef.current;
    if (!box) return;
    box.style.height = 'auto';
    const height = box.scrollHeight;
    box.style.height = `${Math.min(height, PROMPT_MAX_HEIGHT)}px`;
    if (!draft) setStacked(false);
    else if (!stacked && height > ONE_LINE) setStacked(true);
  }, [draft, stacked]);
  // The point just above the back link: once it passes under the header, the head widens
  const [headTop, widened] = useScrolledPastHeader();

  // Scrolled: the header slides away (tablet up, see globals.css); it comes back on the way up or on leaving
  useEffect(() => {
    const root = document.documentElement;
    if (widened) root.dataset.chatScrolled = '';
    else delete root.dataset.chatScrolled;
    return () => {
      delete root.dataset.chatScrolled;
    };
  }, [widened]);

  // A card that left Beranda is only in this device's Arsip
  const saved = !card && insightId ? items.find((item) => item.insightId === insightId) : undefined;
  const shown: ChatCard | null =
    card ?? (saved ? { title: saved.title, verdict: saved.verdict ?? null } : null);
  const used = messages.filter((message) => message.role === 'user').length;
  // Each of the reader's questions with the replies that follow it, until the next question
  const exchanges: { start: number; items: { message: ChatMessage; i: number }[] }[] = [];
  messages.forEach((message, i) => {
    const last = exchanges.at(-1);
    if (message.role === 'user' || !last) exchanges.push({ start: i, items: [{ message, i }] });
    else last.items.push({ message, i });
  });
  const left = Math.max(threadLimit - used, 0);
  const canSend = draft.trim() !== '' && draft.length <= MESSAGE_MAX && left > 0 && !sending && shown !== null;

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages.length, sending]);

  async function send(event?: FormEvent) {
    event?.preventDefault();
    if (!canSend) return;
    const message = draft.trim();
    setSending(true);
    setStatus(null);
    setMessages((current) => [...current, { id: null, role: 'user', content: message, rating: null, reason: null }]);
    setDraft('');

    let result: ChatResponse;
    try {
      const response = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(threadId ? { threadId, message } : { insightId, card: saved, message }),
      });
      result = (await response.json()) as ChatResponse;
    } catch {
      result = { ok: false, error: { code: 'upstream', message: 'Elias belum bisa dihubungi. Periksa koneksi lalu coba lagi.' } };
    }
    setSending(false);

    if (!result.ok) {
      // Nothing was saved: take the message back into the box so it can be sent again
      setMessages((current) => current.slice(0, -1));
      setDraft(message);
      setStatus({ tone: 'error', text: result.error.message });
      return;
    }
    setMessages((current) => [...current, { id: result.messageId, role: 'elias', content: result.reply, rating: null, reason: null }]);
    // The first message opened the thread: give the conversation its own address
    if (!threadId) router.replace(`/chat/${result.threadId}`);
  }

  // Shown at once; the old rating comes back if the save fails. RLS only lets
  // the thread's owner rate, and only the rating columns (chat_feedback migration)
  async function rate(id: number, rating: ChatRating | null, reason: ChatFeedbackReason | null) {
    const before = messages.find((message) => message.id === id);
    if (!before) return;
    const apply = (next: Pick<ChatMessage, 'rating' | 'reason'>) =>
      setMessages((current) => current.map((message) => (message.id === id ? { ...message, ...next } : message)));
    apply({ rating, reason });
    const { error } = await createClient().from('chat_messages').update({ rating, reason }).eq('id', id);
    if (error) {
      apply({ rating: before.rating, reason: before.reason });
      setStatus({ tone: 'error', text: 'Penilaian gagal disimpan. Coba lagi.' });
    }
  }

  if (!shown) {
    // Waiting for the Arsip to load before saying the card is gone
    if (!hydrated) return null;
    return (
      <section data-animate="page-item" className="mx-auto flex w-full max-w-[720px] flex-col gap-4 pb-16">
        <h1 className="text-2xl font-bold">Tren ini tidak ditemukan</h1>
        <p className="text-md text-gray-600">
          Tren di Beranda hanya tersedia 5 hari. Simpan tren ke Arsip agar tetap bisa kamu tanyakan ke Elias.
        </p>
        <div className="flex flex-wrap gap-2.5">
          <Link href="/" className={outlineButton}>
            Ke Beranda
          </Link>
          <Link href="/arsip" className={outlineButton}>
            Ke Arsip
          </Link>
        </div>
      </section>
    );
  }

  return (
    <div data-animate="page-item" className="flex w-full flex-col gap-8">
      <div ref={headTop} aria-hidden className="-mb-8 h-0" />
      {/* Under the header at rest (72px, 80px on desktop); at the very top once the header has slid away */}
      <div className={`${stickyHead} ${widened ? 'md:top-0' : 'md:top-[72px] laptop:top-20'}`}>
        {/* 720px at rest; the page's full width once scrolled (tablet up) */}
        <div
          className={`pointer-events-auto mx-auto w-full transition-[max-width] duration-300 ease-out ${widened ? 'max-w-[720px] md:max-w-full' : 'max-w-[720px]'}`}
        >
          {/* One card: the way back to the list, then the trend the conversation is about */}
          <article className="flex flex-col gap-6 rounded-xl bg-bg-white p-8 shadow-card">
            <Link href="/chat" className="flex w-fit items-center gap-2 text-md font-semibold text-primary transition-colors hover:text-ember">
              <ArrowLeft size={24} aria-hidden />
              Kembali ke Semua Percakapan
            </Link>
            <h1 className="text-2xl font-semibold text-txt-black">{shown.title}</h1>
          </article>
        </div>
      </div>

      {/* One group per question with Elias's replies to it: on mobile the question stays pinned while they scroll */}
      <ol aria-label="Percakapan" aria-live="polite" className={`${column} flex flex-col gap-8`}>
        {exchanges.map(({ start, items }, g) => (
          <li key={start} className="flex flex-col gap-8">
            {items.map(({ message, i }) =>
              message.role === 'user' ? (
                <UserMessage key={i} content={message.content} />
              ) : (
                <div key={i} className={eliasBubble}>
                  <span className="text-xs font-bold text-primary uppercase">Elias AI</span>
                  <ReplyText text={message.content} />
                  <ReplyActions
                    content={message.content}
                    rating={message.rating}
                    reason={message.reason}
                    onRate={message.id === null ? undefined : (rating, reason) => rate(message.id!, rating, reason)}
                  />
                </div>
              ),
            )}
            {sending && g === exchanges.length - 1 && (
              <div className={`${eliasBubble} flex-row items-center gap-2 text-sm`}>
                <CircleNotch size={16} weight="bold" aria-hidden className="shrink-0 text-primary motion-safe:animate-spin" />
                Elias sedang menulis… model gratis kadang butuh sampai satu menit.
              </div>
            )}
          </li>
        ))}
      </ol>
      {/* Scrolled to with room for the prompt box that covers the bottom of the screen */}
      <div ref={endRef} aria-hidden className="-mt-8 h-0 scroll-mb-48" />

      {messages.length === 0 && !sending && (
        <ul aria-label="Contoh pertanyaan" className={`${column} flex flex-wrap gap-2`}>
          {suggestions.map((text) => (
            <li key={text}>
              <button
                type="button"
                onClick={() => setDraft(text)}
                className="rounded-full border border-disabled-surface px-3 py-1.5 text-sm text-gray-600 transition-colors hover:border-txt-black hover:text-txt-black"
              >
                {text}
              </button>
            </li>
          ))}
        </ul>
      )}

      <div className={stickyPrompt}>
        <div className={`${column} pointer-events-auto flex flex-col gap-2.5`}>
          <FormMessage status={status} />
          {left > 0 ? (
            <form onSubmit={send}>
              {/* Figma 557:19598 (default) and 557:19597 (hover): one row, the send button opening into
                  "Kirim Pesan" while the field is hovered or focused */}
              <div
                className={`group flex rounded-[20px] border border-disabled-surface bg-bg-white p-1.5 transition-colors focus-within:border-primary ${
                  stacked ? 'flex-col gap-2.5' : 'items-end gap-3'
                }`}
              >
                <label htmlFor="chat-message" className="sr-only">
                  Pesan untuk Elias
                </label>
                <textarea
                  ref={promptRef}
                  id="chat-message"
                  rows={1}
                  value={draft}
                  maxLength={MESSAGE_MAX}
                  disabled={sending}
                  onChange={(e) => setDraft(e.target.value)}
                  onKeyDown={(e) => {
                    // Enter sends, Shift+Enter starts a new line; never while an IME is composing
                    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                      e.preventDefault();
                      send();
                    }
                  }}
                  placeholder="Tanya Elias Soal Trend Ini"
                  className={`scrollbar-quiet max-h-48 min-h-9 min-w-0 resize-none bg-transparent p-1.5 text-md text-txt-black outline-none placeholder:text-disabled-content disabled:opacity-60 ${
                    stacked ? 'w-full' : 'flex-1'
                  }`}
                />
                <div className={`flex shrink-0 items-center gap-3 ${stacked ? 'self-end' : 'pb-0.5'}`}>
                  {draft.length >= COUNT_FROM && (
                    <span className="text-xs text-disabled-content">
                      {draft.length}/{MESSAGE_MAX}
                    </span>
                  )}
                  <button
                    type="submit"
                    disabled={!canSend}
                    aria-busy={sending}
                    className="flex items-center rounded-full bg-primary p-1 text-bg-white transition-[padding,background-color] duration-200 ease-out group-focus-within:px-3 group-hover:px-3 hover:enabled:bg-ember disabled:cursor-not-allowed aria-busy:bg-primary-subtle"
                  >
                    {/* The label's column grows from nothing, so the pill opens smoothly; it is the button's name either way */}
                    <span className="grid grid-cols-[0fr] transition-[grid-template-columns] duration-200 ease-out group-focus-within:grid-cols-[1fr] group-hover:grid-cols-[1fr]">
                      <span className="overflow-hidden text-md font-medium whitespace-nowrap">
                        <span className="pr-1.5">Kirim Pesan</span>
                      </span>
                    </span>
                    <ArrowUpRight size={24} aria-hidden className="shrink-0" />
                  </button>
                </div>
              </div>
            </form>
          ) : (
            <p className="rounded-[20px] bg-neutral-100 px-4 py-3 text-sm text-gray-600">
              Percakapan ini sudah mencapai {threadLimit} pesan. Mulai percakapan baru dari tren itu di Beranda atau Arsip.
            </p>
          )}
          <p className="text-center text-xs text-disabled-content">
            Elias hanya membahas tren ini. Jadi jangan tulis informasi rahasia.
            {left > 0 && ` Sisa ${left} pesan di percakapan ini.`}
          </p>
        </div>
      </div>
    </div>
  );
}
