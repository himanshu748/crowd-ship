export const SEEDS = [
  {
    id: "snack-catcher",
    name: "Snack Catcher",
    emoji: "🍩",
    description: "Canvas arcade game: catch falling snacks with a paddle.",
  },
  {
    id: "focus-timer",
    name: "Focus Timer",
    emoji: "⏱️",
    description: "A 25 minute focus timer with start, pause and reset.",
  },
  {
    id: "blank-stage",
    name: "Blank Stage",
    emoji: "🎭",
    description: "An empty page with a title. Build anything.",
  },
] as const;

export type Seed = (typeof SEEDS)[number];
export type SeedId = Seed["id"];

export const SEED_IDS = SEEDS.map((s) => s.id) as [SeedId, ...SeedId[]];
