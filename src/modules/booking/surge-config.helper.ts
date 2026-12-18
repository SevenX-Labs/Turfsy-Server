import { PrismaService } from '../../prisma/prisma.service';

export interface TurfSurgeConfig {
  turfId: string;
  surgeEnabled: boolean;
  maxMultiplier: number;
  calendarSurgeEnabled: boolean;
  primeEveningsEnabled: boolean;
  fridayPrimeEnabled: boolean;
  weekendSurgeEnabled: boolean;
  specialEventsEnabled: boolean;
  occupancySurgeEnabled: boolean;
  cancellationSurgeEnabled: boolean;
  surgeRequireApproval: boolean;
}

export const DEFAULT_SURGE_VALUES: Omit<TurfSurgeConfig, 'turfId'> = {
  surgeEnabled: true,
  maxMultiplier: 1.3,
  calendarSurgeEnabled: true,
  primeEveningsEnabled: true,
  fridayPrimeEnabled: true,
  weekendSurgeEnabled: true,
  specialEventsEnabled: true,
  occupancySurgeEnabled: true,
  cancellationSurgeEnabled: true,
  surgeRequireApproval: false,
};

export function normalizeSurgeConfig(
  turfId: string,
  row?: Partial<TurfSurgeConfig> | null,
): TurfSurgeConfig {
  const rawCap =
    typeof row?.maxMultiplier === 'number' && !Number.isNaN(row.maxMultiplier)
      ? row.maxMultiplier
      : DEFAULT_SURGE_VALUES.maxMultiplier;

  return {
    turfId,
    surgeEnabled: row?.surgeEnabled ?? DEFAULT_SURGE_VALUES.surgeEnabled,
    maxMultiplier: Math.round(Math.min(1.5, Math.max(1.0, rawCap)) * 100) / 100,
    calendarSurgeEnabled:
      row?.calendarSurgeEnabled ?? DEFAULT_SURGE_VALUES.calendarSurgeEnabled,
    primeEveningsEnabled:
      row?.primeEveningsEnabled ?? DEFAULT_SURGE_VALUES.primeEveningsEnabled,
    fridayPrimeEnabled:
      row?.fridayPrimeEnabled ?? DEFAULT_SURGE_VALUES.fridayPrimeEnabled,
    weekendSurgeEnabled:
      row?.weekendSurgeEnabled ?? DEFAULT_SURGE_VALUES.weekendSurgeEnabled,
    specialEventsEnabled:
      row?.specialEventsEnabled ?? DEFAULT_SURGE_VALUES.specialEventsEnabled,
    occupancySurgeEnabled:
      row?.occupancySurgeEnabled ?? DEFAULT_SURGE_VALUES.occupancySurgeEnabled,
    cancellationSurgeEnabled:
      row?.cancellationSurgeEnabled ??
      DEFAULT_SURGE_VALUES.cancellationSurgeEnabled,
    surgeRequireApproval:
      row?.surgeRequireApproval ?? DEFAULT_SURGE_VALUES.surgeRequireApproval,
  };
}

export function getEffectiveMaxMultiplier(config: TurfSurgeConfig): number {
  if (!config.surgeEnabled) return 1.0;
  const clamped = Math.min(1.5, Math.max(1.0, config.maxMultiplier || 1.3));
  return config.surgeRequireApproval ? Math.min(clamped, 1.2) : clamped;
}

export function clampSurgeMultiplier(
  rawMultiplier: number,
  config: TurfSurgeConfig,
): number {
  if (!config.surgeEnabled) return 1.0;
  const cap = getEffectiveMaxMultiplier(config);
  const clamped = Math.min(Math.max(1.0, rawMultiplier), cap);
  return Math.round(clamped * 100) / 100;
}

export async function ensureSurgeSettingsTable(prisma: PrismaService) {
  if (typeof (prisma as any).$executeRawUnsafe !== 'function') return;
  await (prisma as any).$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS "turf_surge_settings" (
      "id" TEXT NOT NULL,
      "turf_id" TEXT NOT NULL,
      "surge_enabled" BOOLEAN NOT NULL DEFAULT true,
      "max_multiplier" DOUBLE PRECISION NOT NULL DEFAULT 1.3,
      "calendar_surge_enabled" BOOLEAN NOT NULL DEFAULT true,
      "prime_evenings_enabled" BOOLEAN NOT NULL DEFAULT true,
      "friday_prime_enabled" BOOLEAN NOT NULL DEFAULT true,
      "weekend_surge_enabled" BOOLEAN NOT NULL DEFAULT true,
      "special_events_enabled" BOOLEAN NOT NULL DEFAULT true,
      "occupancy_surge_enabled" BOOLEAN NOT NULL DEFAULT true,
      "cancellation_surge_enabled" BOOLEAN NOT NULL DEFAULT true,
      "surge_require_approval" BOOLEAN NOT NULL DEFAULT false,
      "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
      CONSTRAINT "turf_surge_settings_pkey" PRIMARY KEY ("id")
    );
  `);
  await (prisma as any).$executeRawUnsafe(
    `CREATE UNIQUE INDEX IF NOT EXISTS "turf_surge_settings_turf_id_key" ON "turf_surge_settings"("turf_id");`,
  );
}

export async function getTurfSurgeConfig(
  prisma: PrismaService,
  turfId: string,
): Promise<TurfSurgeConfig> {
  try {
    const repo = (prisma as any).turfSurgeSettings;
    if (!repo?.findUnique) return normalizeSurgeConfig(turfId);
    const row = await repo.findUnique({ where: { turfId } });
    return normalizeSurgeConfig(turfId, row);
  } catch {
    return normalizeSurgeConfig(turfId);
  }
}

export async function getTurfSurgeConfigMap(
  prisma: PrismaService,
  turfIds: string[],
): Promise<Map<string, TurfSurgeConfig>> {
  const map = new Map<string, TurfSurgeConfig>();
  for (const id of turfIds) {
    map.set(id, normalizeSurgeConfig(id));
  }
  if (!turfIds.length) return map;

  try {
    const repo = (prisma as any).turfSurgeSettings;
    if (!repo?.findMany) return map;
    const rows = await repo.findMany({ where: { turfId: { in: turfIds } } });
    for (const row of rows || []) {
      map.set(row.turfId, normalizeSurgeConfig(row.turfId, row));
    }
  } catch {
    // Table may not exist yet before migration — defaults apply cleanly
  }
  return map;
}

export async function upsertTurfSurgeConfig(
  prisma: PrismaService,
  turfId: string,
  patch: Partial<Omit<TurfSurgeConfig, 'turfId'>>,
): Promise<TurfSurgeConfig> {
  const normalizedPatch = {
    ...(patch.surgeEnabled !== undefined && { surgeEnabled: patch.surgeEnabled }),
    ...(patch.maxMultiplier !== undefined && {
      maxMultiplier: Math.round(Math.min(1.5, Math.max(1.0, patch.maxMultiplier)) * 100) / 100,
    }),
    ...(patch.calendarSurgeEnabled !== undefined && {
      calendarSurgeEnabled: patch.calendarSurgeEnabled,
    }),
    ...(patch.primeEveningsEnabled !== undefined && {
      primeEveningsEnabled: patch.primeEveningsEnabled,
    }),
    ...(patch.fridayPrimeEnabled !== undefined && {
      fridayPrimeEnabled: patch.fridayPrimeEnabled,
    }),
    ...(patch.weekendSurgeEnabled !== undefined && {
      weekendSurgeEnabled: patch.weekendSurgeEnabled,
    }),
    ...(patch.specialEventsEnabled !== undefined && {
      specialEventsEnabled: patch.specialEventsEnabled,
    }),
    ...(patch.occupancySurgeEnabled !== undefined && {
      occupancySurgeEnabled: patch.occupancySurgeEnabled,
    }),
    ...(patch.cancellationSurgeEnabled !== undefined && {
      cancellationSurgeEnabled: patch.cancellationSurgeEnabled,
    }),
    ...(patch.surgeRequireApproval !== undefined && {
      surgeRequireApproval: patch.surgeRequireApproval,
    }),
  };

  const repo = (prisma as any).turfSurgeSettings;
  if (!repo?.upsert) {
    return normalizeSurgeConfig(turfId, normalizedPatch);
  }

  try {
    const saved = await repo.upsert({
      where: { turfId },
      update: normalizedPatch,
      create: { turfId, ...normalizedPatch },
    });
    return normalizeSurgeConfig(turfId, saved);
  } catch (err: any) {
    if (err?.code === 'P2021' || String(err?.message || '').includes('turf_surge_settings')) {
      await ensureSurgeSettingsTable(prisma);
      const saved = await repo.upsert({
        where: { turfId },
        update: normalizedPatch,
        create: { turfId, ...normalizedPatch },
      });
      return normalizeSurgeConfig(turfId, saved);
    }
    throw err;
  }
}
