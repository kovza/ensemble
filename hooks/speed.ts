// How often the board checks your sessions: the "Refresh speed" setting, as a pure lookup.

/** One speed: how often sessions on this computer are checked, and cloud sessions (0: never). */
export type Speed = { localMs: number; cloudMs: number }

/** The choices the setting offers, by the name the person picks. */
export const SPEEDS = {
  Normal: { localMs: 3_000, cloudMs: 15_000 },
  Fast: { localMs: 2_000, cloudMs: 15_000 },
  Relaxed: { localMs: 10_000, cloudMs: 60_000 },
  'Local only': { localMs: 3_000, cloudMs: 0 },
} as const satisfies Record<string, Speed>

export type SpeedName = keyof typeof SPEEDS
export const DEFAULT_SPEED: SpeedName = 'Normal'
const isSpeedName = (name: unknown): name is SpeedName => typeof name === 'string' && Object.hasOwn(SPEEDS, name)

/** Bounds no choice may pass: the local check at most every 2 s, the cloud at most every 15 s. */
const LOCAL_MS = { min: 2_000, max: 60_000 }
const CLOUD_MS = { min: 15_000, max: 5 * 60_000 }

const clamp = (n: number, { min, max }: { min: number; max: number }) => Math.min(max, Math.max(min, n))

/** The speed the setting names; anything else (unset, an old or hand-edited value) is Normal. */
export function speedOf(options: Readonly<Record<string, unknown>> | undefined): Speed {
  const name = options?.refreshSpeed
  const picked: Speed = SPEEDS[isSpeedName(name) ? name : DEFAULT_SPEED]
  return {
    localMs: clamp(picked.localMs, LOCAL_MS),
    cloudMs: picked.cloudMs <= 0 ? 0 : clamp(picked.cloudMs, CLOUD_MS),
  }
}
