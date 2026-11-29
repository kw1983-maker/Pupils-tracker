"use client";

import { useEffect, useState, type RefObject } from "react";

const current = () =>
  (document.fullscreenElement as HTMLElement | null) ?? document.body;

/**
 * Where an overlay should portal to: `document.body` normally, but the
 * fullscreen element while one is active — anything portaled to <body> is
 * invisible during fullscreen (Present mode, the Phonics full-screen stage).
 * Null only during server rendering.
 *
 * Pass `ownRef` (the overlay's own root) so the overlay stays put when the
 * fullscreen element is *inside* it (e.g. a video in a modal going full
 * screen). Re-portaling then would move the overlay into its own child,
 * remount it, and throw away the very element that just went full screen.
 */
export function useFullscreenPortalTarget(
  ownRef?: RefObject<HTMLElement | null>,
): HTMLElement | null {
  const [target, setTarget] = useState<HTMLElement | null>(() =>
    typeof document === "undefined" ? null : current()
  );

  useEffect(() => {
    const update = () => {
      const fs = document.fullscreenElement;
      if (fs && ownRef?.current?.contains(fs)) return;
      setTarget(current());
    };
    update();
    document.addEventListener("fullscreenchange", update);
    return () => document.removeEventListener("fullscreenchange", update);
  }, [ownRef]);

  return target;
}
