'use client';

import type { ReactNode } from 'react';
import { ArchiveProvider } from '@/lib/archive';
import type { HeaderAccount } from '@/lib/headerAccount';
import Footer from '../Footer';
import AppHeader from './AppHeader';

/**
 * Shared frame for the app pages: header, page column, footer. Page content
 * marks its blocks with `data-animate="page-item"` to join the entrance,
 * which is CSS (globals.css, `[data-shell]`) so it plays on first paint
 * instead of after hydration. `userId` is null for guests; it scopes the
 * saved-trend archive. `account` fills the header's account panel
 * (lib/headerAccount). A page's `backdrop` is drawn behind everything,
 * header included. `footer={false}` leaves the footer out, for a page whose
 * bottom belongs to something else (a chat conversation's prompt box).
 */
export default function AppShell({
  userId,
  account = null,
  backdrop,
  footer = true,
  children,
}: {
  userId: string | null;
  account?: HeaderAccount | null;
  backdrop?: ReactNode;
  footer?: boolean;
  children: ReactNode;
}) {
  return (
    <ArchiveProvider userId={userId}>
      {/* overflow-x clip, not hidden: no scroll container, so the sticky header and chat bands still stick */}
      <div data-shell className="relative isolate flex min-h-screen flex-col overflow-x-clip bg-bg-white">
        {backdrop && <div className="absolute inset-0 -z-10">{backdrop}</div>}
        <AppHeader signedIn={userId !== null} account={account} />
        <main className="mx-auto w-full max-w-[1440px] flex-1 px-4 pt-8 md:px-[30px] md:pt-12 laptop:px-20 laptop:pt-14">
          {children}
        </main>
        {footer && <Footer />}
      </div>
    </ArchiveProvider>
  );
}
