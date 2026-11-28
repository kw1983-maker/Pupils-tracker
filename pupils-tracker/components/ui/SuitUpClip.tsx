"use client";

import { useState } from "react";
import { suitClipSrc, type PetSuit } from "@/lib/pet-suits";
import { isSfxMuted } from "@/lib/sound";
import { Overlay } from "@/components/ui/Modal";
import { Button } from "@/components/ui/Button";

/**
 * The voiced suit-up clip, full-screen over the class board: the pet changes
 * into its super suit and says its line. Plays once and hands back with
 * onDone — when it ends, when skipped, or straight away if the clip is
 * missing, so a lost file never strands the pupil on a black screen.
 *
 * The voice is in the clip's own soundtrack, so it honours the shared pet
 * Sound toggle by muting the video rather than skipping it.
 */
export function SuitUpClip({
  suit,
  petName,
  onDone,
}: {
  suit: PetSuit;
  petName: string;
  onDone: () => void;
}) {
  const [muted] = useState(() => isSfxMuted());

  return (
    <Overlay
      label={`${petName} suits up in the ${suit.name}`}
      onEscape={onDone}
      // Under the confetti layer (z-55/60), like the hatching ceremony.
      className="z-50 bg-scrim/70 p-4 backdrop-blur-sm"
    >
      <div className="card flex w-full max-w-3xl flex-col items-center gap-3 p-4 text-center">
        <p className="text-xs font-bold uppercase tracking-wider text-brand-600">
          Super suit!
        </p>
        <video
          src={suitClipSrc(suit.species)}
          autoPlay
          playsInline
          muted={muted}
          onEnded={onDone}
          onError={onDone}
          className="aspect-video w-full rounded-md bg-surface"
        />
        <p className="pet-speech-bubble w-full max-w-lg text-base font-bold leading-snug text-paper-800">
          “{suit.suitUpLine}”
        </p>
        <p className="font-display text-xl font-bold text-paper-800">
          {petName} is wearing the {suit.name}!
        </p>
        <Button onClick={onDone} autoFocus>
          Hooray!
        </Button>
      </div>
    </Overlay>
  );
}
