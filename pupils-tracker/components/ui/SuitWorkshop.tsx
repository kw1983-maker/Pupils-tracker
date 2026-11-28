"use client";

import { Check, Film, Shield, Star } from "lucide-react";
import { powerById } from "@/lib/pet-powers";
import { spriteFor } from "@/lib/pets";
import { suitSpriteSrc, type PetSuit } from "@/lib/pet-suits";
import { Button } from "@/components/ui/Button";
import { EmptyState } from "@/components/ui/EmptyState";

/**
 * The pet modal's Suit tab: the species' one super suit, bought once with
 * marks. The suited picture is shown before it is bought, so a pupil can see
 * what they are saving for.
 */
export function SuitWorkshop({
  suit,
  speciesLabel,
  isEgg,
  owned,
  wearing,
  balance,
  onBuy,
  onReplay,
  onToggleWear,
}: {
  suit?: PetSuit;
  speciesLabel: string;
  isEgg: boolean;
  owned: boolean;
  wearing: boolean;
  balance: number;
  onBuy: () => void;
  /** Watch the suit-up clip again. */
  onReplay: () => void;
  onToggleWear: () => void;
}) {
  if (!suit) {
    return (
      <EmptyState title="Suit coming soon">
        The {speciesLabel}&apos;s super suit is still being made. The Dragon has
        one already!
      </EmptyState>
    );
  }
  if (isEgg) {
    return (
      <EmptyState title="Hatch first">
        There&apos;s nobody in the egg to wear the {suit.name} yet. Positive
        points will hatch it.
      </EmptyState>
    );
  }

  const power = powerById(suit.powerId);
  const canAfford = balance >= suit.cost;
  const short = suit.cost - balance;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-2xs font-bold uppercase tracking-wider text-paper-400">
          Super suit
        </p>
        <span className="inline-flex items-center gap-1 rounded-full bg-brand-50 px-2.5 py-0.5 text-xs font-extrabold tabular-nums text-brand-700">
          <Star className="h-3.5 w-3.5" aria-hidden />
          {balance} marks to spend
        </span>
      </div>

      <div
        className={`flex flex-col items-center gap-3 rounded-md border p-4 text-center sm:flex-row sm:text-left ${
          owned ? "border-warning bg-warning-bg" : "border-paper-100 bg-surface shadow-paper"
        }`}
      >
        {/* Fixed-size static public asset — next/image adds nothing here. */}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={suitSpriteSrc(suit.species)}
          alt={`${speciesLabel} in the ${suit.name}`}
          width={144}
          height={144}
          draggable={false}
          // Until the picture exists, show the plain pet, not a broken image.
          onError={(e) => {
            const fallback = spriteFor(suit.species, "adult");
            if (!e.currentTarget.src.endsWith(fallback)) e.currentTarget.src = fallback;
          }}
          className="h-36 w-36 shrink-0 object-contain"
        />
        <div className="flex min-w-0 flex-1 flex-col gap-1.5">
          <p className="font-display text-xl font-bold text-paper-800">{suit.name}</p>
          <p className="text-sm text-paper-600">{suit.blurb}</p>
          {power && (
            <p className="text-sm font-bold text-warning-ink">
              <span aria-hidden>{power.emoji}</span> Suit power: {power.label}
              <span className="block text-xs font-normal text-paper-500">
                {power.blurb}
              </span>
            </p>
          )}

          {owned ? (
            <div className="mt-1 flex flex-wrap items-center justify-center gap-2 sm:justify-start">
              <span className="inline-flex items-center gap-1 rounded-md bg-surface px-2.5 py-1.5 text-xs font-bold text-warning-ink">
                <Check className="h-3.5 w-3.5" aria-hidden />
                Owned
              </span>
              <Button type="button" variant="ghost" size="sm" onClick={onToggleWear} aria-pressed={wearing}>
                <Shield className="h-3.5 w-3.5" aria-hidden />
                {wearing ? "Take suit off" : "Put suit on"}
              </Button>
              <Button type="button" variant="ghost" size="sm" onClick={onReplay}>
                <Film className="h-3.5 w-3.5" aria-hidden />
                Watch suit-up
              </Button>
            </div>
          ) : (
            <button
              type="button"
              disabled={!canAfford}
              onClick={onBuy}
              title={
                canAfford
                  ? `Buy for ${suit.cost} marks`
                  : `${short} more mark${short === 1 ? "" : "s"} needed`
              }
              className={`mt-1 inline-flex items-center justify-center gap-1 self-center rounded-md px-4 py-2 text-sm font-bold tabular-nums outline-none transition-colors focus-visible:shadow-ring sm:self-start ${
                canAfford
                  ? "bg-brand-500 text-surface hover:bg-brand-600"
                  : "cursor-not-allowed bg-paper-100 text-paper-500"
              }`}
            >
              {canAfford ? (
                <>
                  Suit up · <Star className="h-3.5 w-3.5" aria-hidden /> {suit.cost}
                </>
              ) : (
                `${short} more needed`
              )}
            </button>
          )}
        </div>
      </div>

      <p className="text-xs text-paper-500">
        One suit per pet. It stays with the {speciesLabel}{" "}
        even if you switch pets and come back. Spending marks never changes the pet&apos;s level.
      </p>
    </div>
  );
}
