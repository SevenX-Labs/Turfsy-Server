import { PricingService } from './pricing.service';

describe('PricingService (Surge Controls)', () => {
  const buildService = (configRow: any = null, bookedEveningCount = 0) => {
    const prisma: any = {
      turfSurgeSettings: {
        findUnique: jest.fn().mockResolvedValue(configRow),
      },
      specialEvent: {
        findFirst: jest.fn().mockResolvedValue(null),
      },
      booking: {
        count: jest.fn().mockResolvedValue(bookedEveningCount),
        findMany: jest.fn().mockResolvedValue([]),
      },
      waitlist: {
        findMany: jest.fn().mockResolvedValue([]),
      },
    };
    return new PricingService(prisma);
  };

  // Friday 2026-12-18 20:00 (Friday Prime 1.4x raw)
  const fridayDate = new Date('2026-12-18T00:00:00');
  // Saturday 2026-12-19 20:00 (Weekend Prime 1.5x raw)
  const saturdayDate = new Date('2026-12-19T00:00:00');

  it('returns base rate (1.0x) with no badge when Smart Surge is OFF', async () => {
    const service = buildService({ surgeEnabled: false }, 5);
    const res = await service.calculateSlotPrice({
      turfId: 'turf-1',
      basePrice: 1000,
      date: saturdayDate,
      startTime: '20:00',
      durationMins: 60,
    });

    expect(res.totalSurgeMultiplier).toBe(1.0);
    expect(res.finalPrice).toBe(1000);
    expect(res.badge).toBeNull();
  });

  it('caps combined calendar + occupancy surge at default maxMultiplier (1.3x)', async () => {
    // 5/6 evening slots booked -> occupancy > 75% (1.3x) stacked with Friday Prime (1.4x) -> capped at 1.3x
    const service = buildService(null, 5);
    const res = await service.calculateSlotPrice({
      turfId: 'turf-1',
      basePrice: 1000,
      date: fridayDate,
      startTime: '20:00',
      durationMins: 60,
    });

    expect(res.totalSurgeMultiplier).toBe(1.3);
    expect(res.finalPrice).toBe(1300);
  });

  it('respects individual window toggles (Friday Prime OFF, Weekend ON capped at 1.5x)', async () => {
    const service = buildService({
      surgeEnabled: true,
      maxMultiplier: 1.5,
      calendarSurgeEnabled: true,
      primeEveningsEnabled: true,
      fridayPrimeEnabled: false,
      weekendSurgeEnabled: true,
      specialEventsEnabled: true,
      occupancySurgeEnabled: false,
      cancellationSurgeEnabled: true,
      surgeRequireApproval: false,
    });

    const friRes = await service.calculateSlotPrice({
      turfId: 'turf-1',
      basePrice: 1000,
      date: fridayDate,
      startTime: '20:00',
      durationMins: 60,
    });
    expect(friRes.totalSurgeMultiplier).toBe(1.0);
    expect(friRes.finalPrice).toBe(1000);

    const satRes = await service.calculateSlotPrice({
      turfId: 'turf-1',
      basePrice: 1000,
      date: saturdayDate,
      startTime: '20:00',
      durationMins: 60,
    });
    expect(satRes.totalSurgeMultiplier).toBe(1.5);
    expect(satRes.finalPrice).toBe(1500);
  });

  it('disables occupancy surge when occupancySurgeEnabled is false', async () => {
    // Weekday afternoon (calendar 1.0x) + high evening bookings (would be 1.3x if occupancy enabled)
    const service = buildService({
      surgeEnabled: true,
      maxMultiplier: 1.5,
      occupancySurgeEnabled: false,
    }, 5);

    const mondayDay = new Date('2026-12-21T00:00:00');
    const res = await service.calculateSlotPrice({
      turfId: 'turf-1',
      basePrice: 1000,
      date: mondayDay,
      startTime: '14:00',
      durationMins: 60,
    });

    expect(res.occupancySurgeMultiplier).toBe(1.0);
    expect(res.totalSurgeMultiplier).toBe(1.0);
    expect(res.finalPrice).toBe(1000);
  });

  it('respects surgeRequireApproval guard by holding auto surge at 1.2x', async () => {
    const service = buildService({
      surgeEnabled: true,
      maxMultiplier: 1.5,
      surgeRequireApproval: true,
    });

    const res = await service.calculateSlotPrice({
      turfId: 'turf-1',
      basePrice: 1000,
      date: saturdayDate,
      startTime: '20:00',
      durationMins: 60,
    });

    expect(res.totalSurgeMultiplier).toBe(1.2);
    expect(res.finalPrice).toBe(1200);
  });
});
