// Superpowers a pupil buys for their pet with the marks they have earned.
//
// The economy deliberately has two tracks, like XP and gold in a game:
//   • LEVEL comes from every positive mark a pupil has ever earned and never
//     goes down (see getPupilExp in lib/store.tsx). Buying a power cannot
//     de-level a pet or send it back to being an egg.
//   • BALANCE is the NET mark total — negatives included — minus whatever has
//     been spent (see getPupilBalance). So poor behaviour costs buying power
//     while the pet itself keeps everything it has grown. Always recoverable:
//     earning positives lifts the balance back, and it never drops below zero.
//
// A bought power adds a button to the pet's row: its own sound effect, colour,
// floating glyphs and animation. Sounds are one clip per power rather than one
// per species — a fire breath sounds the same whichever animal makes it — so
// the whole set is 8 clips, not 120. Generate with:
//   npm run gen:power-sounds

/** Particle behaviours. Named for what they look like, not what they do. */
export type PowerMotion =
  | "rise"    // flames licking upward, flickering
  | "fall"    // shards dropping and scattering
  | "jagged"  // an instant, sharp strike
  | "float"   // bubbles wobbling gently up
  | "spiral"  // caught in a vortex
  | "arc"     // a sweeping curve
  | "spray"   // an even radial burst
  | "soar"    // launched hard upward
  | "beam";   // a dead-straight bolt fired level, no spread

export interface PetPower {
  /** Stable key stored on each purchase record. */
  id: string;
  label: string;
  emoji: string;
  /** Marks it costs to buy. 0 for an exclusive power, which is never for sale. */
  cost: number;
  /**
   * Species this power belongs to and no other. An exclusive power is kept out
   * of the shop entirely: it arrives with the pet, as the thing that makes
   * earning that pet worth doing. Buying it would undo that in one tap.
   *
   * It reaches a duel through SPECIES_SIGNATURE in lib/pet-pk.ts, which hits for
   * a flat SIGNATURE_STRENGTH — so an exclusive is a distinct look and sound,
   * not extra damage, and cannot unbalance PK.
   */
  exclusive?: string;
  /**
   * Set on a super-suit power (lib/pet-suits.ts): it is unlocked by buying the
   * species' suit, not by being the species. Suit powers are exclusive too, so
   * they stay out of the shop.
   */
  suit?: true;
  /**
   * Particle art to borrow from another power (public/pets/effects/<id>.png),
   * for powers that have no sprite of their own.
   */
  effect?: string;
  /** Shown in the shop. */
  blurb: string;
  /** Said in the speech bubble when the power is used (text only). */
  shout: string;
  /** Floating glyphs, matching the CARE_GLYPHS pattern in Pets.tsx. */
  glyphs: [string, string, string];
  /** Prompt for scripts/generate-power-sounds.mjs (ElevenLabs sound effects). */
  sfx: string;
  /** Colour washed over the scene the instant the power fires. */
  tint: string;
  /**
   * How this power's particles move. Every power used to throw the same radial
   * fan, so eight powers were really one effect in eight colours — fire drifted
   * sideways like confetti and ice floated upward. Each motion below has its own
   * trajectory and keyframes (see .pet-fx.is-<motion> in globals.css).
   */
  motion: PowerMotion;
}

// Three price tiers so there is something to save towards. With the default 2
// marks per award, 10 is about five good moments and 30 is a sustained run.
export const PET_POWERS: PetPower[] = [
  {
    id: "sparkle",
    motion: "spray",
    tint: "rgba(253, 231, 166, 0.95)",
    label: "Magic Sparkle",
    emoji: "✨",
    cost: 10,
    blurb: "Showers the room in glitter.",
    shout: "Sparkle burst!",
    glyphs: ["✨", "💫", "⭐"],
    sfx: "a magical sparkle shimmer chime, light and twinkly, short, clean, no music",
  },
  {
    id: "bubble",
    motion: "float",
    tint: "rgba(207, 225, 251, 0.95)",
    label: "Bubble Blast",
    emoji: "🫧",
    cost: 10,
    blurb: "Blows a stream of giant bubbles.",
    shout: "Bubble blast!",
    glyphs: ["🫧", "💧", "○"],
    sfx: "playful bubbles blowing and popping, light and bouncy, short, clean, no music",
  },
  {
    id: "fire",
    motion: "rise",
    tint: "rgba(253, 146, 60, 0.95)",
    label: "Fire Breath",
    emoji: "🔥",
    cost: 20,
    blurb: "Breathes a mighty jet of flame.",
    shout: "Fire breath!",
    glyphs: ["🔥", "💥", "🌋"],
    sfx: "a cartoon dragon breathing a whoosh of fire, short flame burst, clean, no music",
  },
  {
    id: "frost",
    motion: "fall",
    tint: "rgba(186, 230, 253, 0.95)",
    label: "Frost Breath",
    emoji: "❄️",
    cost: 20,
    blurb: "Freezes everything in one puff.",
    shout: "Frost breath!",
    glyphs: ["❄️", "🧊", "✨"],
    sfx: "a magical ice freezing whoosh with crystal crackle, short, clean, no music",
  },
  {
    id: "lightning",
    motion: "jagged",
    tint: "rgba(255, 255, 255, 0.98)",
    label: "Lightning Dash",
    emoji: "⚡",
    cost: 20,
    blurb: "Moves quicker than you can blink.",
    shout: "Lightning dash!",
    glyphs: ["⚡", "💨", "✨"],
    sfx: "a quick electric zap and crackle whoosh, short and snappy, clean, no music",
  },
  {
    id: "whirlwind",
    motion: "spiral",
    tint: "rgba(203, 213, 225, 0.95)",
    label: "Whirlwind",
    emoji: "🌪️",
    cost: 30,
    blurb: "Spins up a friendly tornado.",
    shout: "Whirlwind spin!",
    glyphs: ["🌪️", "💨", "🍃"],
    sfx: "a swirling wind gust whoosh spinning up, short, clean, no music",
  },
  {
    id: "rainbow",
    motion: "arc",
    tint: "rgba(244, 171, 220, 0.95)",
    label: "Rainbow Trail",
    emoji: "🌈",
    cost: 30,
    blurb: "Leaves a rainbow wherever it goes.",
    shout: "Rainbow trail!",
    glyphs: ["🌈", "✨", "💖"],
    sfx: "a soft magical rising shimmer with a gentle chime, dreamy, short, clean, no music",
  },
  {
    id: "flight",
    motion: "soar",
    tint: "rgba(191, 219, 254, 0.95)",
    label: "Super Flight",
    emoji: "🦸",
    cost: 30,
    blurb: "Soars right up into the clouds.",
    shout: "Up, up and away!",
    glyphs: ["🦸", "☁️", "💨"],
    sfx: "a heroic whoosh of something flying past fast, short, clean, no music",
  },
  {
    id: "laser",
    exclusive: "robot",
    motion: "beam",
    tint: "rgba(34, 211, 238, 0.95)",
    label: "Laser Beam",
    emoji: "🔷",
    cost: 0,
    blurb: "The robot's own beam. Not for sale.",
    shout: "Laser beam!",
    glyphs: ["🔷", "💥", "✨"],
    sfx: "a sci-fi laser beam firing, sharp electric zap with a rising whine, short, clean, no music",
  },
  // ---- Dragon super suit: Thunder Suit (lib/pet-suits.ts) ----
  {
    id: "sky-glide",
    exclusive: "dragon",
    suit: true,
    effect: "flight",
    motion: "soar",
    tint: "rgba(191, 219, 254, 0.95)",
    label: "Sky Glide",
    emoji: "🪽",
    cost: 0,
    blurb: "Rocket boots on! Swoops right across the sky.",
    shout: "Sky glide!",
    glyphs: ["☁️", "💨", "🔥"],
    sfx: "a rocket-boot whoosh swooping past and back, jet flame hiss, heroic, short, clean, no music",
  },
  // ---- Fox super suit: Shadow Ninja Suit ----
  {
    id: "shadow-dash",
    exclusive: "fox",
    suit: true,
    effect: "whirlwind",
    motion: "jagged",
    tint: "rgba(129, 140, 248, 0.95)",
    label: "Shadow Dash",
    emoji: "🥷",
    cost: 0,
    blurb: "Zips side to side so fast it leaves a blur.",
    shout: "Shadow dash!",
    glyphs: ["💨", "⭐", "✨"],
    sfx: "a super fast ninja dash, quick swooshing whooshes left and right with a tiny shing, short, clean, no music",
  },
  // ---- Cat super suit: Space Explorer Suit ----
  {
    id: "moon-bounce",
    exclusive: "cat",
    suit: true,
    effect: "sparkle",
    motion: "float",
    tint: "rgba(196, 181, 253, 0.95)",
    label: "Moon Bounce",
    emoji: "🌙",
    cost: 0,
    blurb: "Jetpack on! Floats up in big, slow moon hops.",
    shout: "Moon bounce!",
    glyphs: ["🌙", "⭐", "✨"],
    sfx: "a playful low-gravity moon bounce, soft springy boings with a gentle jetpack puff and twinkling stars, short, clean, no music",
  },
  // ---- Owl super suit: Night Knight Suit ----
  {
    id: "moonbeam-swoop",
    exclusive: "owl",
    suit: true,
    effect: "flight",
    motion: "arc",
    tint: "rgba(147, 197, 253, 0.95)",
    label: "Moonbeam Swoop",
    emoji: "🌕",
    cost: 0,
    blurb: "Cape out! Swoops round in a big silver moonbeam loop.",
    shout: "Moonbeam swoop!",
    glyphs: ["🌙", "🛡️", "✨"],
    sfx: "a heroic owl swooping through the night air, a soft whoosh of wings and a cape flap with a bright magical shimmer, short, clean, no music",
  },
  // ---- Penguin super suit: Ice Racer Suit ----
  {
    id: "ice-slide",
    exclusive: "penguin",
    suit: true,
    effect: "frost",
    motion: "arc",
    tint: "rgba(165, 243, 252, 0.95)",
    label: "Ice Slide",
    emoji: "⛸️",
    cost: 0,
    blurb: "Skates on! Zooms across the ice on its belly and spins to a stop.",
    shout: "Ice slide!",
    glyphs: ["❄️", "💨", "✨"],
    sfx: "a fast penguin belly slide across ice, a smooth skating swoosh with crunchy ice spray and a sparkly twirl at the end, short, clean, no music",
  },
  // ---- Rabbit super suit: Garden Ranger Suit ----
  {
    id: "carrot-hop",
    exclusive: "rabbit",
    suit: true,
    effect: "rainbow",
    motion: "spray",
    tint: "rgba(190, 242, 100, 0.95)",
    label: "Carrot Hop",
    emoji: "🥕",
    cost: 0,
    blurb: "Leaf cape on! Three super-springy hops that pop flowers up.",
    shout: "Carrot hop!",
    glyphs: ["🥕", "🌼", "🍃"],
    sfx: "three quick springy bunny hops, bouncy boing boing boing with a soft leafy rustle and a cheerful flower pop sparkle, short, clean, no music",
  },
  // ---- Dino super suit: Volcano Explorer Suit ----
  {
    id: "volcano-stomp",
    exclusive: "dino",
    suit: true,
    effect: "fire",
    motion: "rise",
    tint: "rgba(251, 146, 60, 0.95)",
    label: "Volcano Stomp",
    emoji: "🌋",
    cost: 0,
    blurb: "Big boots on! Stomps so hard the ground rumbles and lava sparks fly.",
    shout: "Volcano stomp!",
    glyphs: ["🌋", "🔥", "🦖"],
    sfx: "two heavy cartoon dinosaur stomps that shake the ground, a deep rumble and a fizzy volcano lava burst, short, clean, no music",
  },
];

/** The powers a pupil can actually spend marks on — the shop's whole catalog. */
export const SHOP_POWERS = PET_POWERS.filter((p) => !p.exclusive);

export const powerById = (id: string): PetPower | undefined =>
  PET_POWERS.find((p) => p.id === id);

// Bump when the sound clips are regenerated so browsers drop cached copies.
export const PET_POWER_VERSION = "1";

// Bump when the particle art is replaced.
export const PET_EFFECT_VERSION = "1";

/**
 * The particle sprite a power throws (public/pets/effects/<id>.png, prepared by
 * scripts/prepare-effect-sprites.py). The emoji in `glyphs` stays as the
 * fallback: 🔥 always read as the fire emoji rather than as fire, which is what
 * this art replaces, but it still covers a missing or failed image.
 */
export function effectSrc(powerId: string): string {
  const id = powerById(powerId)?.effect ?? powerId;
  return `/pets/effects/${id}.png?v=${PET_EFFECT_VERSION}`;
}

export function powerSoundSrc(powerId: string): string {
  return `/pets/powers/${powerId}.mp3?v=${PET_POWER_VERSION}`;
}
