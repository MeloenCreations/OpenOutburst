import {
  MAX_PRIMARY_WEAPON_LEVEL,
  MAX_SUB_WEAPON_LEVEL,
  MAX_SUB_WEAPON_SLOTS,
  MODIFIER_UPGRADE_IDS,
  PLAYER_DASH_COOLDOWN_SEC,
  STARTER_WEAPONS,
  SUB_WEAPON_IDS,
  SURVIVAL_UPGRADE_IDS,
  UPGRADE_DEFS,
  isSubWeaponId,
  type EvolvedWeaponId,
  type ModifierUpgradeId,
  type Prng,
  type SubWeaponId,
  type SurvivalUpgradeId,
  type UpgradeCard,
  type WeaponId,
} from '@openoutburst/shared';

export interface PlayerUpgradeState {
  weaponId: WeaponId;
  weaponLevel: number;
  evolvedWeaponId?: EvolvedWeaponId;
  subWeapons: Array<{ id: SubWeaponId; level: number }>;
  mods: Record<ModifierUpgradeId, number>;
  survivalStacks: Record<SurvivalUpgradeId, number>;
  upgradeQueue: Array<[UpgradeCard, UpgradeCard, UpgradeCard]>;
}

export interface SimPlayerUpgradeTarget extends PlayerUpgradeState {
  hp: number;
  maxHp: number;
  shield: number;
  maxShield: number;
  speedMultiplier?: number;
  dashMaxCooldownSec?: number;
  dashDistanceMultiplier?: number;
  pickupRadius: number;
}

interface WeightedCandidate {
  weight: number;
  card: UpgradeCard;
}

export function createInitialMods(): Record<ModifierUpgradeId, number> {
  return {
    multishot: 0,
    ricochet: 0,
    piercing: 0,
    explosive_rounds: 0,
    homing_guidance: 0,
    split_shot: 0,
    overclocked_crits: 0,
  };
}

export function createInitialSurvivalStacks(): Record<SurvivalUpgradeId, number> {
  return {
    stim_pack: 0,
    adrenaline_boots: 0,
    phase_thrusters: 0,
    graviton_magnet: 0,
    nano_shield: 0,
  };
}

function makeFallbackStimCard(): UpgradeCard {
  const def = UPGRADE_DEFS.stim_pack;
  return {
    id: def.id,
    category: def.category,
    rarity: def.rarity,
    title: def.title,
    description: def.description,
    statDelta: def.statDelta,
    icon: def.icon,
  };
}

function pickWeightedWithoutReplacement(
  pool: readonly WeightedCandidate[],
  count: number,
  prng: Prng,
): UpgradeCard[] {
  const remaining = [...pool];
  const picked: UpgradeCard[] = [];

  while (picked.length < count && remaining.length > 0) {
    let totalWeight = 0;
    for (const item of remaining) {
      totalWeight += item.weight;
    }

    let chosenIdx = remaining.length - 1;
    if (totalWeight <= 0) {
      chosenIdx = Math.floor(prng.next() * remaining.length);
    } else {
      let roll = prng.next() * totalWeight;
      for (let i = 0; i < remaining.length; i++) {
        const entry = remaining[i];
        if (!entry) continue;
        roll -= entry.weight;
        if (roll <= 0) {
          chosenIdx = i;
          break;
        }
      }
    }

    const [chosen] = remaining.splice(chosenIdx, 1);
    if (chosen) {
      picked.push(chosen.card);
    }
  }

  return picked;
}

export function rollUpgradeOffer(
  player: PlayerUpgradeState,
  prng: Prng,
  options?: { legendaryOnly?: boolean },
): [UpgradeCard, UpgradeCard, UpgradeCard] {
  const candidates: WeightedCandidate[] = [];

  if (player.weaponLevel < MAX_PRIMARY_WEAPON_LEVEL) {
    const def = UPGRADE_DEFS.weapon_tier;
    const weaponDef = STARTER_WEAPONS[player.weaponId];
    candidates.push({
      weight: def.weight,
      card: {
        id: def.id,
        category: def.category,
        rarity: def.rarity,
        title: `${weaponDef.name} Lv ${player.weaponLevel + 1}`,
        description: def.description,
        statDelta: def.statDelta,
        icon: def.icon,
      },
    });
  } else if (!player.evolvedWeaponId) {
    const def = UPGRADE_DEFS.weapon_evolution;
    const evo = STARTER_WEAPONS[player.weaponId].evolution;
    candidates.push({
      weight: def.weight,
      card: {
        id: def.id,
        category: def.category,
        rarity: 'legendary',
        title: evo.name,
        description: evo.summary,
        statDelta: def.statDelta,
        icon: def.icon,
      },
    });
  }

  for (const modId of MODIFIER_UPGRADE_IDS) {
    const def = UPGRADE_DEFS[modId];
    const currentStacks = player.mods[modId] ?? 0;
    if (currentStacks < def.maxStacks) {
      candidates.push({
        weight: def.weight,
        card: {
          id: def.id,
          category: def.category,
          rarity: def.rarity,
          title: def.title,
          description: def.description,
          statDelta: def.statDelta,
          icon: def.icon,
        },
      });
    }
  }

  for (const subId of SUB_WEAPON_IDS) {
    const def = UPGRADE_DEFS[subId];
    const existing = player.subWeapons.find((sw) => sw.id === subId);
    if (existing) {
      if (existing.level < MAX_SUB_WEAPON_LEVEL) {
        candidates.push({
          weight: def.weight,
          card: {
            id: def.id,
            category: def.category,
            rarity: def.rarity,
            title: `${def.title} Lv ${existing.level + 1}`,
            description: def.description,
            statDelta: def.statDelta,
            icon: def.icon,
          },
        });
      }
    } else if (player.subWeapons.length < MAX_SUB_WEAPON_SLOTS) {
      candidates.push({
        weight: def.weight,
        card: {
          id: def.id,
          category: def.category,
          rarity: def.rarity,
          title: def.title,
          description: def.description,
          statDelta: def.statDelta,
          icon: def.icon,
        },
      });
    }
  }

  for (const survId of SURVIVAL_UPGRADE_IDS) {
    const def = UPGRADE_DEFS[survId];
    const currentStacks = player.survivalStacks[survId] ?? 0;
    if (currentStacks < def.maxStacks) {
      candidates.push({
        weight: def.weight,
        card: {
          id: def.id,
          category: def.category,
          rarity: def.rarity,
          title: def.title,
          description: def.description,
          statDelta: def.statDelta,
          icon: def.icon,
        },
      });
    }
  }

  const picked: UpgradeCard[] = [];
  if (options?.legendaryOnly) {
    const highTier = candidates.filter(
      (c) => c.card.rarity === 'legendary' || c.card.rarity === 'epic',
    );
    const otherTier = candidates.filter(
      (c) => c.card.rarity !== 'legendary' && c.card.rarity !== 'epic',
    );
    picked.push(...pickWeightedWithoutReplacement(highTier, 3, prng));
    if (picked.length < 3) {
      picked.push(...pickWeightedWithoutReplacement(otherTier, 3 - picked.length, prng));
    }
  } else {
    picked.push(...pickWeightedWithoutReplacement(candidates, 3, prng));
  }

  while (picked.length < 3) {
    picked.push(makeFallbackStimCard());
  }

  return [picked[0]!, picked[1]!, picked[2]!];
}

export function applyUpgradeCard(
  player: SimPlayerUpgradeTarget,
  card: UpgradeCard,
): { healAmount?: number } {
  if (card.id === 'weapon_tier') {
    if (player.weaponLevel < MAX_PRIMARY_WEAPON_LEVEL) {
      player.weaponLevel += 1;
    }
    return {};
  }

  if (card.id === 'weapon_evolution') {
    if (!player.evolvedWeaponId) {
      player.evolvedWeaponId = STARTER_WEAPONS[player.weaponId].evolution.id;
    }
    return {};
  }

  if (isSubWeaponId(card.id)) {
    const existing = player.subWeapons.find((sw) => sw.id === card.id);
    if (existing) {
      if (existing.level < MAX_SUB_WEAPON_LEVEL) {
        existing.level += 1;
      }
    } else if (player.subWeapons.length < MAX_SUB_WEAPON_SLOTS) {
      player.subWeapons.push({ id: card.id, level: 1 });
    }
    return {};
  }

  if ((MODIFIER_UPGRADE_IDS as readonly string[]).includes(card.id)) {
    const modId = card.id as ModifierUpgradeId;
    const maxStacks = UPGRADE_DEFS[modId].maxStacks;
    player.mods[modId] = Math.min(maxStacks, (player.mods[modId] ?? 0) + 1);
    return {};
  }

  if ((SURVIVAL_UPGRADE_IDS as readonly string[]).includes(card.id)) {
    const survId = card.id as SurvivalUpgradeId;
    const maxStacks = UPGRADE_DEFS[survId].maxStacks;
    player.survivalStacks[survId] = Math.min(
      maxStacks,
      (player.survivalStacks[survId] ?? 0) + 1,
    );

    switch (survId) {
      case 'stim_pack': {
        player.maxHp += 25;
        const healTarget = Math.round(player.maxHp * 0.35);
        const prevHp = player.hp;
        player.hp = Math.min(player.maxHp, player.hp + healTarget);
        const healed = Math.max(0, Math.round(player.hp - prevHp));
        return healed > 0 ? { healAmount: healed } : {};
      }
      case 'adrenaline_boots':
        player.speedMultiplier = (player.speedMultiplier ?? 1.0) * 1.12;
        return {};
      case 'phase_thrusters':
        player.dashMaxCooldownSec =
          (player.dashMaxCooldownSec ?? PLAYER_DASH_COOLDOWN_SEC) * 0.8;
        player.dashDistanceMultiplier = (player.dashDistanceMultiplier ?? 1.0) * 1.15;
        return {};
      case 'graviton_magnet':
        player.pickupRadius = Math.round(player.pickupRadius * 1.45);
        return {};
      case 'nano_shield':
        player.maxShield += 20;
        player.shield = Math.min(player.maxShield, player.shield + 20);
        return {};
    }
  }

  return {};
}
