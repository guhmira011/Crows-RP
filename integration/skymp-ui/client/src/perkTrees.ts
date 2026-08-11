/**
 * FormIDs vanilla das árvores One-Handed e Sneak (Skyrim SE).
 * Usado pelo ProgressionApplicator para conceder perks no cliente de todos os jogadores.
 */
export const ONE_HANDED_PERK_IDS: readonly number[] = [
  0x000babe4, // Armsman 1
  0x00079343, // Armsman 2
  0x00079342, // Armsman 3
  0x00079344, // Armsman 4
  0x00079345, // Armsman 5
  0x00052d50, // Fighting Stance
  0x0003fffa, // Hack and Slash 1
  0x000c3678, // Hack and Slash 2
  0x000c3679, // Hack and Slash 3
  0x0005f592, // Bone Breaker 1
  0x000c1e92, // Bone Breaker 2
  0x000c1e93, // Bone Breaker 3
  0x0005f56f, // Bladesman 1
  0x000c1e90, // Bladesman 2
  0x000c1e91, // Bladesman 3
  0x00106256, // Dual Flurry 1
  0x00106257, // Dual Flurry 2
  0x00106258, // Dual Savagery
  0x0003af81, // Savage Strike
  0x000cb406, // Critical Charge
  0x0003afa6, // Paralyzing Strike
];

export const SNEAK_PERK_IDS: readonly number[] = [
  0x000be126, // Stealth 1
  0x000c07c6, // Stealth 2
  0x000c07c7, // Stealth 3
  0x000c07c8, // Stealth 4
  0x000c07c9, // Stealth 5
  0x00058210, // Backstab
  0x001036f0, // Deadly Aim
  0x00058211, // Assassin's Blade
  0x00058213, // Muffled Movement
  0x0005820c, // Light Foot
  0x00105f23, // Silent Roll
  0x00105f24, // Silence
  0x00058214, // Shadow Warrior
];

/** Bônus de skill (além da base 15) a partir do qual liberamos a árvore completa. */
export const FULL_TREE_SKILL_BONUS = 80;
