'use client';

import { useEffect, useRef, useState } from 'react';

// How long "Tersalin" stays before the copy icon comes back
const COPIED_MS = 2000;

/**
 * The Clipboard API only exists on https and localhost, so on the dev server
 * opened by its network address (a phone on the same Wi-Fi) it is missing:
 * there the text is copied the older way, from a hidden selection.
 */
async function writeText(text: string): Promise<void> {
  if (navigator.clipboard && window.isSecureContext) {
    try {
      await navigator.clipboard.writeText(text);
      return;
    } catch {
      // Permission denied: try the older way below
    }
  }
  const area = document.createElement('textarea');
  area.value = text;
  area.setAttribute('readonly', '');
  area.style.position = 'fixed';
  area.style.opacity = '0';
  document.body.appendChild(area);
  area.select();
  const copied = document.execCommand('copy');
  area.remove();
  if (!copied) throw new Error('copy failed');
}

/** Copies `content` to the clipboard; `copied` is "done" or "failed" for a moment afterwards. */
export function useCopy(content: string) {
  const [copied, setCopied] = useState<'done' | 'failed' | null>(null);
  const timer = useRef<number>(undefined);

  useEffect(() => () => clearTimeout(timer.current), []);

  async function copy() {
    try {
      await writeText(content);
      setCopied('done');
    } catch {
      setCopied('failed');
    }
    clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setCopied(null), COPIED_MS);
  }

  return { copied, copy };
}
