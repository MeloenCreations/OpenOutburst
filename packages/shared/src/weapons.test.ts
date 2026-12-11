import { describe, expect, it } from 'vitest';
import { isClientMessageType } from './protocol.js';
import { getWeaponProfile, isWeaponId, STARTER_WEAPON_IDS, STARTER_WEAPONS } from './weapons.js';

describe('starter weapons & protocol helpers', () => {
  it('defines all 4 starter weapons with evolutions', () => {
    expect(STARTER_WEAPON_IDS).toEqual([
      'pulse_ar',
      'breacher_shotgun',
      'rail_lance',
      'cryo_plasma',
    ]);

    for (const id of STARTER_WEAPON_IDS) {
      const def = STARTER_WEAPONS[id];
      expect(isWeaponId(id)).toBe(true);
      expect(def.base.damage).toBeGreaterThan(0);
      expect(def.base.fireRate).toBeGreaterThan(0);
      expect(def.base.projectileSpeed).toBeGreaterThan(0);
      expect(def.evolution.id).toBeTruthy();
      expect(def.evolution.profile.damage).toBeGreaterThan(def.base.damage);
    }

    expect(isWeaponId('unknown_gun')).toBe(false);
  });

  it('scales weapon profiles from Lv 1 to Lv 5 and returns evolved stats when evolved', () => {
    const arLv1 = getWeaponProfile('pulse_ar', 1);
    const arLv5 = getWeaponProfile('pulse_ar', 5);
    const arEvo = getWeaponProfile('pulse_ar', 5, true);
    expect(arLv5.damage).toBeGreaterThan(arLv1.damage);
    expect(arLv5.fireRate).toBeGreaterThan(arLv1.fireRate);
    expect(arEvo.ricochet).toBe(2);
    expect(arEvo.pellets).toBe(2);

    const sgLv1 = getWeaponProfile('breacher_shotgun', 1);
    const sgLv4 = getWeaponProfile('breacher_shotgun', 4);
    expect(sgLv1.pellets).toBe(6);
    expect(sgLv4.pellets).toBe(8);

    const railLv1 = getWeaponProfile('rail_lance', 1);
    const railLv3 = getWeaponProfile('rail_lance', 3);
    expect(railLv1.pierce).toBe(3);
    expect(railLv3.pierce).toBe(5);

    const cryoLv1 = getWeaponProfile('cryo_plasma', 1);
    expect(cryoLv1.slowFactor).toBe(0.75);
    expect(cryoLv1.slowDurationSec).toBeGreaterThan(0);
  });

  it('validates client message discriminants', () => {
    expect(isClientMessageType('create_room')).toBe(true);
    expect(isClientMessageType('input')).toBe(true);
    expect(isClientMessageType('pick_upgrade')).toBe(true);
    expect(isClientMessageType('not_a_message')).toBe(false);
    expect(isClientMessageType(42)).toBe(false);
  });
});
