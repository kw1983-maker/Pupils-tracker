// Super suits: each species has ONE suit, bought once with the same marks the
// Superpower shop spends (see lib/pet-powers.ts for the economy).
//
// A suit changes how the pet looks (public/pets/suits/<species>.png), unlocks
// one suit power, and has a short voiced suit-up clip
// (public/pets/suits/<species>-suitup.mp4) that plays when it is bought.
//
// Purchases ride the ordinary PetPurchase records: buying a suit stores a
// purchase whose powerId is suitPurchaseId(species). That keeps the balance,
// refunds and cloud sync exactly as they are for powers. Those ids are never
// PET_POWERS ids, so PK (which filters to PET_POWERS) cannot count a suit as
// extra strength — the suit is a look, not damage.

export interface PetSuit {
  species: string;
  /** "Thunder Suit" */
  name: string;
  /** What the pet is wearing. */
  blurb: string;
  /** Marks it costs. */
  cost: number;
  /** The PetPower (lib/pet-powers.ts) the suit unlocks. */
  powerId: string;
  /** What the pet says in its suit-up clip, shown as the caption. */
  suitUpLine: string;
}

export const PET_SUITS: Record<string, PetSuit> = {
  dragon: {
    species: "dragon",
    name: "Thunder Suit",
    blurb: "Winged gold helmet, flame armour, a hero cape and rocket boots.",
    cost: 30,
    powerId: "sky-glide",
    suitUpLine: "Super suit… ON! Rocket boots, cape, helmet! I'm Super Dragon!",
  },
  fox: {
    species: "fox",
    name: "Shadow Ninja Suit",
    blurb: "A navy ninja hood and suit, a red scarf and a gold star belt.",
    cost: 30,
    powerId: "shadow-dash",
    suitUpLine: "Ninja suit… ON! Quick as a shadow! I'm Super Fox!",
  },
  cat: {
    species: "cat",
    name: "Space Explorer Suit",
    blurb: "A white-and-purple space suit, a glass bubble helmet, a star badge and a jetpack.",
    cost: 30,
    powerId: "moon-bounce",
    suitUpLine: "Space suit… ON! Helmet, jetpack, blast off! I'm Super Cat!",
  },
  owl: {
    species: "owl",
    name: "Night Knight Suit",
    blurb: "A silver knight helmet, a starry midnight cape and a crescent-moon shield.",
    cost: 30,
    powerId: "moonbeam-swoop",
    suitUpLine: "Knight suit… ON! Helmet, cape, moon shield! I'm Super Owl!",
  },
  penguin: {
    species: "penguin",
    name: "Ice Racer Suit",
    blurb: "An icy-blue racing suit, frosty goggles, a red scarf and ice skates.",
    cost: 30,
    powerId: "ice-slide",
    suitUpLine: "Racer suit… ON! Goggles, scarf, ice skates! I'm Super Penguin!",
  },
  rabbit: {
    species: "rabbit",
    name: "Garden Ranger Suit",
    blurb: "A leaf-green ranger suit, a carrot badge, a leafy cape and gardening gloves.",
    cost: 30,
    powerId: "carrot-hop",
    suitUpLine: "Ranger suit… ON! Leaf cape, carrot badge, hop hop! I'm Super Rabbit!",
  },
  dino: {
    species: "dino",
    name: "Volcano Explorer Suit",
    blurb: "An orange explorer suit, a helmet with a headlamp, a bone badge and big boots.",
    cost: 30,
    powerId: "volcano-stomp",
    suitUpLine: "Explorer suit… ON! Helmet, headlamp, big boots! I'm Super Dino!",
  },
};

export const suitFor = (species?: string): PetSuit | undefined =>
  species ? PET_SUITS[species] : undefined;

const SUIT_PREFIX = "suit-";

/** The PetPurchase.powerId recorded when a species' suit is bought. */
export const suitPurchaseId = (species: string): string => `${SUIT_PREFIX}${species}`;

/** True for purchase ids that are suits rather than shop powers. */
export const isSuitPurchase = (id: string): boolean => id.startsWith(SUIT_PREFIX);

/** Whether this pupil owns the suit for a species. Suits stay with the species. */
export function ownsSuit(purchaseIds: string[], species?: string): boolean {
  const suit = suitFor(species);
  return !!suit && purchaseIds.includes(suitPurchaseId(suit.species));
}

/**
 * Whether the pet is wearing its suit right now: owned, not taken off, and
 * never on an egg (there is nobody in there to wear it yet).
 */
export function wearsSuit(args: {
  purchaseIds: string[];
  species?: string;
  stageId: string;
  suitOn?: boolean;
}): boolean {
  if (args.stageId === "egg" || args.suitOn === false) return false;
  return ownsSuit(args.purchaseIds, args.species);
}

// Bump when a suit picture or clip is replaced.
export const PET_SUIT_VERSION = "8";

export function suitSpriteSrc(species: string): string {
  return `/pets/suits/${species}.png?v=${PET_SUIT_VERSION}`;
}

export function suitClipSrc(species: string): string {
  return `/pets/suits/${species}-suitup.mp4?v=${PET_SUIT_VERSION}`;
}
