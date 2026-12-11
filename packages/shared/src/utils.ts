import { MAX_NICKNAME_LENGTH, ROOM_CODE_LENGTH } from './constants.js';
import type { Difficulty, GameMode } from './types.js';

export const ROOM_CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

/**
 * Sanitizes a user-supplied nickname: strips control chars & HTML/script-dangerous
 * characters (`<`, `>`, `"`, `'`, `` ` ``, `&`), collapses whitespace, limits length,
 * and falls back to 'Survivor'.
 */
export function sanitizeNickname(raw: unknown): string {
  if (typeof raw !== 'string') {
    return 'Survivor';
  }
  const cleaned = raw
    .replace(/[\u0000-\u001f\u007f-\u009f<>"'`&]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_NICKNAME_LENGTH);
  return cleaned.length > 0 ? cleaned : 'Survivor';
}

/**
 * Normalizes a room code to uppercase alphanumeric up to ROOM_CODE_LENGTH characters.
 */
export function normalizeRoomCode(raw: unknown): string {
  if (typeof raw !== 'string') {
    return '';
  }
  return raw
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, ROOM_CODE_LENGTH);
}

export function isGameMode(value: unknown): value is GameMode {
  return value === 'coop' || value === 'br';
}

export function isDifficulty(value: unknown): value is Difficulty {
  return value === 'normal' || value === 'hard' || value === 'nightmare';
}
