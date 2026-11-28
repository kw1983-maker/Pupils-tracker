import { describe, expect, it } from "vitest";
import { PET_POWERS, SHOP_POWERS, powerById, effectSrc } from "@/lib/pet-powers";
import {
  PET_SUITS,
  isSuitPurchase,
  ownsSuit,
  suitClipSrc,
  suitPurchaseId,
  suitSpriteSrc,
  wearsSuit,
} from "@/lib/pet-suits";
import { toFighter } from "@/lib/pet-pk";

const DRAGON = suitPurchaseId("dragon");

describe("owning a suit", () => {
  it("needs that species' purchase", () => {
    expect(ownsSuit([], "dragon")).toBe(false);
    expect(ownsSuit([DRAGON], "dragon")).toBe(true);
  });

  it("is not shared between species", () => {
    expect(ownsSuit([DRAGON], "fox")).toBe(false);
    expect(ownsSuit([DRAGON], undefined)).toBe(false);
  });

  it("is one suit per species, sold for whole marks", () => {
    for (const [species, suit] of Object.entries(PET_SUITS)) {
      expect(suit.species).toBe(species);
      expect(suit.cost).toBeGreaterThan(0);
      expect(suit.cost % 10).toBe(0);
    }
  });
});

describe("wearing a suit", () => {
  const base = { purchaseIds: [DRAGON], species: "dragon", stageId: "teen" };
  it("is on by default and can be taken off", () => {
    expect(wearsSuit(base)).toBe(true);
    expect(wearsSuit({ ...base, suitOn: true })).toBe(true);
    expect(wearsSuit({ ...base, suitOn: false })).toBe(false);
  });
  it("never happens in the egg", () => {
    expect(wearsSuit({ ...base, stageId: "egg" })).toBe(false);
  });
  it("needs the suit to be owned", () => {
    expect(wearsSuit({ ...base, purchaseIds: [] })).toBe(false);
  });
});

describe("suit assets", () => {
  it("live under public/pets/suits", () => {
    expect(suitSpriteSrc("dragon")).toMatch(/^\/pets\/suits\/dragon\.png\?v=\d+$/);
    expect(suitClipSrc("dragon")).toMatch(/^\/pets\/suits\/dragon-suitup\.mp4\?v=\d+$/);
  });
});

describe("suit powers", () => {
  it("exist, belong to the suit's species and are never for sale", () => {
    for (const suit of Object.values(PET_SUITS)) {
      const p = powerById(suit.powerId);
      expect(p, suit.powerId).toBeDefined();
      expect(p!.exclusive).toBe(suit.species);
      expect(p!.suit).toBe(true);
      expect(SHOP_POWERS).not.toContain(p);
    }
  });

  it("borrow existing particle art", () => {
    expect(effectSrc("sky-glide")).toMatch(/^\/pets\/effects\/flight\.png/);
    expect(effectSrc("fire")).toMatch(/^\/pets\/effects\/fire\.png/);
  });

  it("purchase ids never collide with power ids", () => {
    for (const suit of Object.values(PET_SUITS)) {
      const id = suitPurchaseId(suit.species);
      expect(isSuitPurchase(id)).toBe(true);
      expect(PET_POWERS.some((p) => p.id === id)).toBe(false);
    }
    for (const p of PET_POWERS) expect(isSuitPurchase(p.id)).toBe(false);
  });
});

describe("suits in PK", () => {
  const args = {
    pupilId: "p1",
    pupilName: "Ann",
    species: "dragon",
    stageId: "adult",
    exp: 200,
    powers: ["fire"],
  };
  it("change the look but not the arsenal", () => {
    const plain = toFighter(args);
    const suited = toFighter({ ...args, powers: ["fire", DRAGON] });
    expect(suited.suited).toBe(true);
    expect(plain.suited).toBe(false);
    expect(suited.powers).toEqual(plain.powers);
    expect(suited.level).toBe(plain.level);
  });
  it("respect a suit taken off", () => {
    expect(toFighter({ ...args, powers: [DRAGON], suitOn: false }).suited).toBe(false);
  });
});
