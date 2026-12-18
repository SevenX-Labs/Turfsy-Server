import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import {
  TurfSurgeConfig,
  clampSurgeMultiplier,
  getTurfSurgeConfig,
} from './surge-config.helper';

const EVENING_WINDOW_START = 18; // 18:00
const EVENING_WINDOW_END = 24; // 00:00 (next day)
const TOTAL_EVENING_SLOTS = 6; // 6 one-hour slots from 18:00–00:00

@Injectable()
export class PricingService {
  private readonly logger = new Logger(PricingService.name);

  constructor(private readonly prisma: PrismaService) {}

  private resolveCalendarSlotMultiplier(
    dayOfWeek: number,
    startHour: number,
    specialEvent: { multiplier: number; eventType: string; title: string } | null,
    config: TurfSurgeConfig,
  ): { multiplier: number; reason: string } {
    if (!config.surgeEnabled || !config.calendarSurgeEnabled) {
      return { multiplier: 1.0, reason: 'Calendar Surge Off' };
    }

    if (specialEvent && config.specialEventsEnabled) {
      return {
        multiplier: specialEvent.multiplier,
        reason: `${specialEvent.eventType}: ${specialEvent.title}`,
      };
    }

    // Weekend Prime: Sat–Sun, 18:00–00:00
    if ([0, 6].includes(dayOfWeek) && startHour >= 18) {
      return config.weekendSurgeEnabled
        ? { multiplier: 1.5, reason: 'Weekend Prime' }
        : { multiplier: 1.0, reason: 'Weekend Surge Off' };
    }

    // Weekend Day: Sat–Sun, 06:00–18:00
    if ([0, 6].includes(dayOfWeek) && startHour < 18) {
      return config.weekendSurgeEnabled
        ? { multiplier: 1.2, reason: 'Weekend Day' }
        : { multiplier: 1.0, reason: 'Weekend Surge Off' };
    }

    // Friday Prime: Fri, 18:00–00:00
    if (dayOfWeek === 5 && startHour >= 18) {
      return config.fridayPrimeEnabled
        ? { multiplier: 1.4, reason: 'Friday Prime' }
        : { multiplier: 1.0, reason: 'Friday Prime Off' };
    }

    // Weekday Prime: Mon–Thu, 18:00–00:00
    if ([1, 2, 3, 4].includes(dayOfWeek) && startHour >= 18) {
      return config.primeEveningsEnabled
        ? { multiplier: 1.3, reason: 'Weekday Prime' }
        : { multiplier: 1.0, reason: 'Prime Evenings Off' };
    }

    // Weekday Day: Mon–Fri, 06:00–18:00
    return { multiplier: 1.0, reason: 'Weekday Day' };
  }

  async getCalendarMultiplier(
    date: Date,
    startTime: string,
    turfId: string,
    surgeConfig?: TurfSurgeConfig,
  ): Promise<{ multiplier: number; reason: string }> {
    const config = surgeConfig || (await getTurfSurgeConfig(this.prisma, turfId));
    if (!config.surgeEnabled || !config.calendarSurgeEnabled) {
      return { multiplier: 1.0, reason: 'Calendar Surge Off' };
    }

    const normalizedDate = new Date(date);
    normalizedDate.setHours(0, 0, 0, 0);

    const specialEvent = config.specialEventsEnabled
      ? await this.prisma.specialEvent.findFirst({
          where: {
            date: normalizedDate,
            OR: [{ turfId }, { turfId: null }],
          },
          orderBy: { turfId: 'desc' }, // prefer turf-specific over global
        })
      : null;

    const dayOfWeek = date.getDay(); // 0=Sun, 5=Fri, 6=Sat
    const startHour = parseInt(startTime.split(':')[0], 10);

    return this.resolveCalendarSlotMultiplier(
      dayOfWeek,
      startHour,
      specialEvent,
      config,
    );
  }

  async getClusterOccupancySurge(
    turfId: string,
    date: Date,
  ): Promise<{ multiplier: number; badge: string | null; occupancyPercent: number }> {
    const normalizedDate = new Date(date);
    normalizedDate.setHours(0, 0, 0, 0);

    const bookedCount = await this.prisma.booking.count({
      where: {
        turfId,
        bookingDate: normalizedDate,
        startTime: { gte: '18:00' },
        bookingStatus: {
          notIn: ['CANCELLED', 'NO_SHOW', 'REJECTED'] as any[],
        },
      },
    });

    const occupancy = (bookedCount / TOTAL_EVENING_SLOTS) * 100;

    if (occupancy > 75) {
      return { multiplier: 1.3, badge: '⚡ High Demand', occupancyPercent: occupancy };
    }
    if (occupancy >= 40) {
      return { multiplier: 1.2, badge: '🔥 Filling Fast', occupancyPercent: occupancy };
    }
    return { multiplier: 1.0, badge: null, occupancyPercent: occupancy };
  }

  async calculateSlotPrice(params: {
    turfId: string;
    basePrice: number;
    date: Date;
    startTime: string;
    durationMins: number;
    isWaitlistClaim?: boolean;
    isPostCancellationPublic?: boolean;
  }): Promise<{
    finalPrice: number;
    basePrice: number;
    calendarMultiplier: number;
    calendarReason: string;
    occupancySurgeMultiplier: number;
    totalSurgeMultiplier: number;
    badge: string | null;
    occupancyPercent: number;
  }> {
    const hours = params.durationMins / 60;
    const basePriceForDuration = Math.round(params.basePrice * hours);

    // Waitlisted user claiming within 10-min window: base price only
    if (params.isWaitlistClaim) {
      return {
        finalPrice: basePriceForDuration,
        basePrice: params.basePrice,
        calendarMultiplier: 1.0,
        calendarReason: 'Waitlist Claim',
        occupancySurgeMultiplier: 1.0,
        totalSurgeMultiplier: 1.0,
        badge: null,
        occupancyPercent: 0,
      };
    }

    const surgeConfig = await getTurfSurgeConfig(this.prisma, params.turfId);

    // Master Surge OFF: charge base rate with no multipliers
    if (!surgeConfig.surgeEnabled) {
      return {
        finalPrice: basePriceForDuration,
        basePrice: params.basePrice,
        calendarMultiplier: 1.0,
        calendarReason: 'Smart Surge Off',
        occupancySurgeMultiplier: 1.0,
        totalSurgeMultiplier: 1.0,
        badge: null,
        occupancyPercent: 0,
      };
    }

    // Post-cancellation slot released to public after 10 min
    if (params.isPostCancellationPublic && surgeConfig.cancellationSurgeEnabled) {
      const cappedCancellation = clampSurgeMultiplier(1.2, surgeConfig);
      const finalPrice = Math.round(basePriceForDuration * cappedCancellation);
      return {
        finalPrice,
        basePrice: params.basePrice,
        calendarMultiplier: 1.0,
        calendarReason: 'Post-Cancellation Surge',
        occupancySurgeMultiplier: cappedCancellation,
        totalSurgeMultiplier: cappedCancellation,
        badge: cappedCancellation > 1.0 ? '🔥 Last-Minute Hot Slot' : null,
        occupancyPercent: 0,
      };
    }

    const [calendar, occupancyRaw] = await Promise.all([
      this.getCalendarMultiplier(
        params.date,
        params.startTime,
        params.turfId,
        surgeConfig,
      ),
      this.getClusterOccupancySurge(params.turfId, params.date),
    ]);

    const occupancyMultiplier = surgeConfig.occupancySurgeEnabled
      ? occupancyRaw.multiplier
      : 1.0;
    const occupancyBadge = surgeConfig.occupancySurgeEnabled
      ? occupancyRaw.badge
      : null;

    const totalMultiplier = clampSurgeMultiplier(
      calendar.multiplier * occupancyMultiplier,
      surgeConfig,
    );
    let finalPrice = Math.round(basePriceForDuration * totalMultiplier);
    if (totalMultiplier > 1.0 && finalPrice <= basePriceForDuration && basePriceForDuration > 0) {
      finalPrice = basePriceForDuration + 1;
    }

    const badge =
      totalMultiplier <= 1.0
        ? null
        : occupancyBadge ||
          (calendar.multiplier > 1.0 ? `⚡ ${calendar.reason}` : null);

    return {
      finalPrice,
      basePrice: params.basePrice,
      calendarMultiplier: calendar.multiplier,
      calendarReason: calendar.reason,
      occupancySurgeMultiplier: occupancyMultiplier,
      totalSurgeMultiplier: totalMultiplier,
      badge,
      occupancyPercent: occupancyRaw.occupancyPercent,
    };
  }

  async getSlotPricing(
    turfId: string,
    date: Date,
    openTime: string,
    closeTime: string,
    weekdayDayPrice: number,
  ): Promise<{
    slotPricing: Array<{
      startTime: string;
      endTime: string;
      basePrice: number;
      finalPrice: number;
      surgeMultiplier: number;
      badge: string | null;
      isWaitlistAvailable: boolean;
      waitlistCount: number;
    }>;
    clusterOccupancyPercent: number;
  }> {
    const normalizedDate = new Date(date);
    normalizedDate.setHours(0, 0, 0, 0);

    // Fetch all required data in parallel to avoid N+1 sequential DB queries
    const [
      surgeConfig,
      occupancy,
      specialEvent,
      activeBookings,
      waitlistEntries,
      expiredWaitlists,
    ] = await Promise.all([
      getTurfSurgeConfig(this.prisma, turfId),
      this.getClusterOccupancySurge(turfId, date),
      this.prisma.specialEvent.findFirst({
        where: {
          date: normalizedDate,
          OR: [{ turfId }, { turfId: null }],
        },
        orderBy: { turfId: 'desc' },
      }),
      this.prisma.booking.findMany({
        where: {
          turfId,
          bookingDate: normalizedDate,
          bookingStatus: {
            notIn: ['CANCELLED', 'NO_SHOW', 'REJECTED'] as any[],
          },
        },
        select: { startTime: true, endTime: true },
      }),
      this.prisma.waitlist.findMany({
        where: {
          turfId,
          bookingDate: normalizedDate,
          status: 'WAITING',
        },
        select: { startTime: true },
      }),
      this.prisma.waitlist.findMany({
        where: {
          turfId,
          bookingDate: normalizedDate,
          status: 'EXPIRED',
        },
        select: { startTime: true },
      }),
    ]);

    // Generate 1-hour slots from openTime to closeTime
    const slots: Array<{
      startTime: string;
      endTime: string;
      basePrice: number;
      finalPrice: number;
      surgeMultiplier: number;
      badge: string | null;
      isWaitlistAvailable: boolean;
      waitlistCount: number;
    }> = [];

    const openHour = parseInt(openTime.split(':')[0], 10);
    const closeHour = parseInt(closeTime.split(':')[0], 10);
    const isOvernight = closeHour <= openHour && openTime !== closeTime;
    const is24Hour = openTime === closeTime;

    const maxHour = is24Hour ? 24 : isOvernight ? 24 + closeHour : closeHour;
    const dayOfWeek = normalizedDate.getDay(); // 0=Sun, 6=Sat

    for (let h = openHour; h < maxHour; h++) {
      const hour = h % 24;
      const nextHour = (h + 1) % 24;
      const startTimeStr = `${hour.toString().padStart(2, '0')}:00`;
      const endTimeStr = `${nextHour.toString().padStart(2, '0')}:00`;

      const isBooked = activeBookings.some(
        (b) => b.startTime < endTimeStr && b.endTime > startTimeStr,
      );

      const waitlistCount = waitlistEntries.filter(
        (w) => w.startTime === startTimeStr,
      ).length;

      const isPostCancellationPublic =
        expiredWaitlists.some((w) => w.startTime === startTimeStr) && !isBooked;

      // In-memory calendar surge computation (0 DB roundtrips)
      const calendar = this.resolveCalendarSlotMultiplier(
        dayOfWeek,
        hour,
        specialEvent,
        surgeConfig,
      );
      const occupancyMultiplier =
        surgeConfig.surgeEnabled && surgeConfig.occupancySurgeEnabled
          ? occupancy.multiplier
          : 1.0;
      const occupancyBadge =
        surgeConfig.surgeEnabled && surgeConfig.occupancySurgeEnabled
          ? occupancy.badge
          : null;

      let totalSurgeMultiplier = clampSurgeMultiplier(
        calendar.multiplier * occupancyMultiplier,
        surgeConfig,
      );
      let badge: string | null =
        totalSurgeMultiplier <= 1.0
          ? null
          : occupancyBadge ||
            (calendar.multiplier > 1.0 ? `⚡ ${calendar.reason}` : null);

      if (
        isPostCancellationPublic &&
        surgeConfig.surgeEnabled &&
        surgeConfig.cancellationSurgeEnabled
      ) {
        totalSurgeMultiplier = clampSurgeMultiplier(1.2, surgeConfig);
        badge = totalSurgeMultiplier > 1.0 ? '🔥 Last-Minute Hot Slot' : null;
      }

      let finalPrice = Math.round(weekdayDayPrice * totalSurgeMultiplier);
      if (
        totalSurgeMultiplier > 1.0 &&
        finalPrice <= weekdayDayPrice &&
        weekdayDayPrice > 0
      ) {
        finalPrice = weekdayDayPrice + 1;
      }

      slots.push({
        startTime: startTimeStr,
        endTime: endTimeStr,
        basePrice: weekdayDayPrice,
        finalPrice,
        surgeMultiplier: totalSurgeMultiplier,
        badge,
        isWaitlistAvailable: isBooked,
        waitlistCount,
      });
    }

    return {
      slotPricing: slots,
      clusterOccupancyPercent: occupancy.occupancyPercent,
    };
  }
}
