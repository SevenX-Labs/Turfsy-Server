import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { PaymentType } from '@prisma/client';
import {
  clampSurgeMultiplier,
  getTurfSurgeConfigMap,
} from '../booking/surge-config.helper';

@Injectable()
export class OwnerAnalyticsService {
  constructor(private prisma: PrismaService) {}

  private async getOwnerBookings(ownerAuthId: string) {
    const owner = await this.prisma.ownerProfile.findUnique({
      where: { authId: ownerAuthId },
      include: { turfs: { select: { id: true } } },
    });
    if (!owner) throw new NotFoundException('Owner profile not found');
    const turfIds = owner.turfs.map((t) => t.id);
    return this.prisma.booking.findMany({
      where: { turfId: { in: turfIds } },
      take: 10000, // Maximum cap to prevent OOM
    });
  }

  async getTotalRevenue(ownerAuthId: string) {
    const bookings = await this.getOwnerBookings(ownerAuthId);
    const total = bookings
      .filter((b) => ['COMPLETED', 'CONFIRMED'].includes(b.bookingStatus))
      .reduce((sum, b) => sum + b.amount, 0);
    return { success: true, data: { totalRevenue: total } };
  }

  async getTotalBookings(ownerAuthId: string) {
    const bookings = await this.getOwnerBookings(ownerAuthId);
    return { success: true, data: { totalBookings: bookings.length } };
  }

  async getCompletedBookings(ownerAuthId: string) {
    const bookings = await this.getOwnerBookings(ownerAuthId);
    const count = bookings.filter((b) =>
      ['COMPLETED', 'CONFIRMED'].includes(b.bookingStatus),
    ).length;
    return { success: true, data: { completedBookings: count } };
  }

  async getCancelledBookings(ownerAuthId: string) {
    const bookings = await this.getOwnerBookings(ownerAuthId);
    const count = bookings.filter(
      (b) => b.bookingStatus === 'CANCELLED',
    ).length;
    return { success: true, data: { cancelledBookings: count } };
  }

  async getRevenueByDate(ownerAuthId: string) {
    const bookings = await this.getOwnerBookings(ownerAuthId);
    const map: { [date: string]: number } = {};
    bookings
      .filter((b) => ['COMPLETED', 'CONFIRMED'].includes(b.bookingStatus))
      .forEach((b) => {
        const date = b.bookingDate.toISOString().split('T')[0];
        map[date] = (map[date] || 0) + b.amount;
      });
    const result = Object.entries(map).map(([date, revenue]) => ({
      date,
      revenue,
    }));
    return {
      success: true,
      data: result.sort((a, b) => a.date.localeCompare(b.date)),
    };
  }

  async getBookingsByDate(ownerAuthId: string) {
    const bookings = await this.getOwnerBookings(ownerAuthId);
    const map: { [date: string]: number } = {};
    bookings.forEach((b) => {
      const date = b.bookingDate.toISOString().split('T')[0];
      map[date] = (map[date] || 0) + 1;
    });
    const result = Object.entries(map).map(([date, count]) => ({
      date,
      count,
    }));
    return {
      success: true,
      data: result.sort((a, b) => a.date.localeCompare(b.date)),
    };
  }

  async getCashVsOnline(ownerAuthId: string) {
    const bookings = await this.getOwnerBookings(ownerAuthId);
    const cashAmount = bookings
      .filter(
        (b) =>
          (b.paymentType === PaymentType.HALF_ONLINE_HALF_CASH ||
            b.paymentType === PaymentType.FULL_CASH) &&
          (['COMPLETED', 'CONFIRMED'].includes(b.bookingStatus) ||
            b.paymentStatus === 'SUCCESS'),
      )
      .reduce((sum, b) => sum + b.amount, 0);
    const onlineAmount = bookings
      .filter(
        (b) =>
          b.paymentType === PaymentType.FULL_ONLINE &&
          (['COMPLETED', 'CONFIRMED'].includes(b.bookingStatus) ||
            b.paymentStatus === 'SUCCESS'),
      )
      .reduce((sum, b) => sum + b.amount, 0);
    return { success: true, data: { cashAmount, onlineAmount } };
  }

  async getPeakHours(ownerAuthId: string) {
    const bookings = await this.getOwnerBookings(ownerAuthId);
    const map: { [hour: string]: number } = {};
    bookings.forEach((b) => {
      const hour = b.startTime.split(':')[0] + ':00';
      map[hour] = (map[hour] || 0) + 1;
    });
    const result = Object.entries(map).map(([hour, count]) => ({
      hour,
      count,
    }));
    return { success: true, data: result.sort((a, b) => b.count - a.count) };
  }

  async getCancellationRate(ownerAuthId: string) {
    const bookings = await this.getOwnerBookings(ownerAuthId);
    const cancelled = bookings.filter(
      (b) => b.bookingStatus === 'CANCELLED',
    ).length;
    const rate = bookings.length > 0 ? (cancelled / bookings.length) * 100 : 0;
    return { success: true, data: { cancellationRate: rate.toFixed(1) + '%' } };
  }

  async getNoShowRate(ownerAuthId: string) {
    const bookings = await this.getOwnerBookings(ownerAuthId);
    const noShow = bookings.filter((b) => b.bookingStatus === 'NO_SHOW').length;
    const rate = bookings.length > 0 ? (noShow / bookings.length) * 100 : 0;
    return { success: true, data: { noShowRate: rate.toFixed(1) + '%' } };
  }

  async getOverallAnalytics(ownerAuthId: string) {
    const bookings = await this.getOwnerBookings(ownerAuthId);
    // (Existing combined logic)
    const totalBookings = bookings.length;
    const completed = bookings.filter((b) =>
      ['COMPLETED', 'CONFIRMED'].includes(b.bookingStatus),
    );
    const cancelled = bookings.filter((b) => b.bookingStatus === 'CANCELLED');
    const noShows = bookings.filter((b) => b.bookingStatus === 'NO_SHOW');
    const totalRevenue = completed.reduce((sum, b) => sum + b.amount, 0);

    return {
      success: true,
      data: {
        totalRevenue,
        totalBookings,
        completedBookings: completed.length,
        cancelledBookings: cancelled.length,
        noShowBookings: noShows.length,
        totalPlayersCount: bookings.reduce(
          (sum, b: any) => sum + (b.playersCount || 0),
          0,
        ),
        avgPlayersPerBooking:
          totalBookings > 0
            ? (
                bookings.reduce(
                  (sum, b: any) => sum + (b.playersCount || 0),
                  0,
                ) / totalBookings
              ).toFixed(1)
            : 0,
        cancellationRate:
          totalBookings > 0
            ? ((cancelled.length / totalBookings) * 100).toFixed(1) + '%'
            : '0%',
        noShowRate:
          totalBookings > 0
            ? ((noShows.length / totalBookings) * 100).toFixed(1) + '%'
            : '0%',
      },
    };
  }

  async getReviewsAndRatings(ownerAuthId: string) {
    const owner = await this.prisma.ownerProfile.findUnique({
      where: { authId: ownerAuthId },
      include: { turfs: { select: { id: true } } },
    });
    if (!owner) throw new NotFoundException('Owner profile not found');

    const turfIds = owner.turfs.map((t) => t.id);
    const ratings = await this.prisma.turfRating.findMany({
      where: { turfId: { in: turfIds } },
      select: { rating: true },
    });

    const totalReviews = ratings.length;
    let averageRating = 0;
    if (totalReviews > 0) {
      const sum = ratings.reduce((acc, curr) => acc + curr.rating, 0);
      averageRating = Number((sum / totalReviews).toFixed(1));
    }

    return { success: true, data: { totalReviews, averageRating } };
  }

  async getTotalVenues(ownerAuthId: string) {
    const owner = await this.prisma.ownerProfile.findUnique({
      where: { authId: ownerAuthId },
      include: { turfs: { select: { id: true } } },
    });
    if (!owner) throw new NotFoundException('Owner profile not found');

    return { success: true, data: { totalVenues: owner.turfs.length } };
  }

  async getVenuesAndRatingsSummary(ownerAuthId: string, turfId?: string) {
    const owner = await this.prisma.ownerProfile.findUnique({
      where: { authId: ownerAuthId },
      include: { turfs: { select: { id: true } } },
    });
    if (!owner) throw new NotFoundException('Owner profile not found');

    let turfIds = owner.turfs.map((t) => t.id);

    // If specifically asked for one turf, filter to just that turf (if the owner owns it)
    if (turfId) {
      const ownsTurf = turfIds.includes(turfId);
      if (!ownsTurf)
        throw new NotFoundException(
          'Turf not found or does not belong to owner',
        );
      turfIds = [turfId];
    }

    const totalVenues = turfIds.length;
    const ratings = await this.prisma.turfRating.findMany({
      where: { turfId: { in: turfIds } },
      select: { rating: true },
    });

    const totalReviews = ratings.length;
    let averageRating = 0;
    if (totalReviews > 0) {
      const sum = ratings.reduce((acc, curr) => acc + curr.rating, 0);
      averageRating = Number((sum / totalReviews).toFixed(1));
    }

    return {
      success: true,
      data: { totalVenues, totalReviews, averageRating },
    };
  }

  private formatHourLabel(timeStr: string): string {
    const hour = parseInt((timeStr || '00:00').split(':')[0], 10);
    if (Number.isNaN(hour)) return timeStr;
    const suffix = hour >= 12 ? 'PM' : 'AM';
    const hour12 = hour % 12 === 0 ? 12 : hour % 12;
    return `${hour12}:00 ${suffix}`;
  }

  private getCalendarBaseMultiplier(dayOfWeek: number, hour: number) {
    if ([0, 6].includes(dayOfWeek) && hour >= 18) return 1.5;
    if ([0, 6].includes(dayOfWeek) && hour < 18) return 1.2;
    if (dayOfWeek === 5 && hour >= 18) return 1.4;
    if ([1, 2, 3, 4].includes(dayOfWeek) && hour >= 18) return 1.3;
    return 1.0;
  }

  async getSurgeSummary(ownerAuthId: string, turfId?: string, month?: string) {
    const owner = await this.prisma.ownerProfile.findUnique({
      where: { authId: ownerAuthId },
      include: {
        turfs: {
          where: { deletedAt: null },
          select: {
            id: true,
            name: true,
            openTime: true,
            closeTime: true,
            weekdayDayPrice: true,
            createdAt: true,
          },
          orderBy: { createdAt: 'desc' },
        },
      },
    });
    if (!owner) throw new NotFoundException('Owner profile not found');

    let selectedTurfs = owner.turfs;
    if (turfId) {
      selectedTurfs = owner.turfs.filter((t) => t.id === turfId);
      if (!selectedTurfs.length) {
        throw new NotFoundException(
          'Turf not found or does not belong to owner',
        );
      }
    }

    const turfIds = selectedTurfs.map((t) => t.id);
    const configMap = await getTurfSurgeConfigMap(this.prisma, turfIds);

    // Determine target month in IST (YYYY-MM)
    const nowIst = new Date(
      new Date().toLocaleString('en-US', { timeZone: 'Asia/Kolkata' }),
    );
    const targetMonthKey =
      month && /^\d{4}-\d{2}$/.test(month)
        ? month
        : `${nowIst.getFullYear()}-${String(nowIst.getMonth() + 1).padStart(2, '0')}`;
    const [tYear, tMonth] = targetMonthKey.split('-').map(Number);
    const monthLabel = new Date(tYear, tMonth - 1, 1).toLocaleString('en-US', {
      month: 'long',
    });

    const bookings = turfIds.length
      ? await this.prisma.booking.findMany({
          where: {
            turfId: { in: turfIds },
            bookingStatus: {
              notIn: ['CANCELLED', 'NO_SHOW', 'REJECTED'] as any[],
            },
          },
          select: {
            id: true,
            turfId: true,
            bookingDate: true,
            startTime: true,
            endTime: true,
            durationMins: true,
            bookingStatus: true,
            amount: true,
            groundCharge: true,
            basePrice: true,
            surgeMultiplier: true,
          },
          take: 10000,
        })
      : [];

    const turfPriceMap = new Map(
      selectedTurfs.map((t) => [t.id, t.weekdayDayPrice || 0]),
    );

    const earnedStatuses = new Set(['COMPLETED', 'CONFIRMED']);
    let monthExtraEarned = 0;
    let totalExtraEarned = 0;
    let surgeBookingsCount = 0;
    let totalSurgeBookingsCount = 0;
    let multiplierSum = 0;

    const slotMap = new Map<
      string,
      {
        key: string;
        dayLabel: string;
        timeLabel: string;
        bookingsCount: number;
        extraEarned: number;
        multiplierSum: number;
      }
    >();

    const dayNames = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
    const fullDayNames = [
      'Sunday',
      'Monday',
      'Tuesday',
      'Wednesday',
      'Thursday',
      'Friday',
      'Saturday',
    ];

    for (const b of bookings) {
      if (!earnedStatuses.has(b.bookingStatus)) continue;
      const mult = Number(b.surgeMultiplier || 1.0);
      if (mult <= 1.0) continue;

      const hours = Math.max(0.5, (b.durationMins || 60) / 60);
      const unitBase =
        typeof b.basePrice === 'number' && b.basePrice > 0
          ? b.basePrice
          : turfPriceMap.get(b.turfId) || 0;
      const baseGround = Math.round(unitBase * hours);
      const finalGround =
        typeof b.groundCharge === 'number' && b.groundCharge > 0
          ? b.groundCharge
          : b.amount;
      const extra =
        baseGround > 0 && finalGround > baseGround
          ? Math.round(finalGround - baseGround)
          : 0;

      totalExtraEarned += extra;
      totalSurgeBookingsCount += 1;
      multiplierSum += mult;

      const dateStr = b.bookingDate.toISOString().split('T')[0];
      if (dateStr.startsWith(targetMonthKey)) {
        monthExtraEarned += extra;
        surgeBookingsCount += 1;
      }

      const d = new Date(dateStr + 'T00:00:00');
      const dayLabel = dayNames[d.getDay()];
      const startHourKey = `${(b.startTime || '00:00').split(':')[0].padStart(2, '0')}:00`;
      const key = `${dayLabel} ${startHourKey}`;
      const existing = slotMap.get(key) || {
        key,
        dayLabel,
        timeLabel: this.formatHourLabel(startHourKey),
        bookingsCount: 0,
        extraEarned: 0,
        multiplierSum: 0,
      };
      existing.bookingsCount += 1;
      existing.extraEarned += extra;
      existing.multiplierSum += mult;
      slotMap.set(key, existing);
    }

    const breakdownBySlot = Array.from(slotMap.values())
      .map((item) => ({
        key: item.key,
        dayLabel: item.dayLabel,
        timeLabel: item.timeLabel,
        bookingsCount: item.bookingsCount,
        extraEarned: item.extraEarned,
        avgMultiplier: Number((item.multiplierSum / item.bookingsCount).toFixed(2)),
      }))
      .sort((a, b) => b.extraEarned - a.extraEarned || b.bookingsCount - a.bookingsCount)
      .slice(0, 6);

    // Build quick lookup set for booked (turfId, dateStr, hourStr)
    const bookedSlotSet = new Set<string>();
    for (const b of bookings) {
      const dateStr = b.bookingDate.toISOString().split('T')[0];
      const sH = parseInt((b.startTime || '0').split(':')[0], 10);
      const eH = parseInt((b.endTime || '0').split(':')[0], 10) || sH + 1;
      const effectiveEnd = eH <= sH ? 24 : eH;
      for (let h = sH; h < effectiveEnd; h++) {
        bookedSlotSet.add(`${b.turfId}|${dateStr}|${h}`);
      }
    }

    // Reality Check: last 30 days occupancy comparison (surge vs non-surge windows)
    let totalSurgeSlots = 0;
    let bookedSurgeSlots = 0;
    let totalNormalSlots = 0;
    let bookedNormalSlots = 0;

    const todayStr = `${nowIst.getFullYear()}-${String(nowIst.getMonth() + 1).padStart(2, '0')}-${String(nowIst.getDate()).padStart(2, '0')}`;
    const todayDate = new Date(todayStr + 'T00:00:00');

    for (const turf of selectedTurfs) {
      const cfg = configMap.get(turf.id)!;
      const openH = parseInt((turf.openTime || '06:00').split(':')[0], 10);
      const closeHRaw = parseInt((turf.closeTime || '23:00').split(':')[0], 10);
      const closeH = closeHRaw <= openH ? 24 : closeHRaw;
      const turfCreatedDate = new Date(
        turf.createdAt.toISOString().split('T')[0] + 'T00:00:00',
      );

      for (let offset = 0; offset < 30; offset++) {
        const day = new Date(todayDate);
        day.setDate(todayDate.getDate() - offset);
        if (day < turfCreatedDate) continue;

        const dStr = `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, '0')}-${String(day.getDate()).padStart(2, '0')}`;
        const dow = day.getDay();

        for (let h = openH; h < closeH; h++) {
          const baseCal = this.getCalendarBaseMultiplier(dow, h);
          const isSurgeWindow = cfg.surgeEnabled && baseCal > 1.0;
          const isBooked = bookedSlotSet.has(`${turf.id}|${dStr}|${h}`);

          if (isSurgeWindow) {
            totalSurgeSlots += 1;
            if (isBooked) bookedSurgeSlots += 1;
          } else {
            totalNormalSlots += 1;
            if (isBooked) bookedNormalSlots += 1;
          }
        }
      }
    }

    const surgeBookedPercent =
      totalSurgeSlots > 0
        ? Math.round((bookedSurgeSlots / totalSurgeSlots) * 100)
        : 0;
    const normalBookedPercent =
      totalNormalSlots > 0
        ? Math.round((bookedNormalSlots / totalNormalSlots) * 100)
        : 0;

    // Empty-slot warning: upcoming high-surge slot (>= 1.3x) with 0 bookings
    let warning: {
      turfId: string;
      turfName: string;
      dayLabel: string;
      timeLabel: string;
      startTime: string;
      currentMultiplier: number;
      suggestedCap: number;
      message: string;
    } | null = null;

    const currentHourIst = nowIst.getHours();
    for (const turf of selectedTurfs) {
      if (warning) break;
      const cfg = configMap.get(turf.id)!;
      if (!cfg.surgeEnabled || !cfg.calendarSurgeEnabled || cfg.maxMultiplier < 1.3) {
        continue;
      }

      const openH = parseInt((turf.openTime || '06:00').split(':')[0], 10);
      const closeHRaw = parseInt((turf.closeTime || '23:00').split(':')[0], 10);
      const closeH = closeHRaw <= openH ? 24 : closeHRaw;

      for (let offset = 0; offset < 5 && !warning; offset++) {
        const day = new Date(todayDate);
        day.setDate(todayDate.getDate() + offset);
        const dStr = `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, '0')}-${String(day.getDate()).padStart(2, '0')}`;
        const dow = day.getDay();

        for (let h = Math.max(18, openH); h < Math.min(23, closeH); h++) {
          if (offset === 0 && h <= currentHourIst + 1) continue;
          const rawCal = this.getCalendarBaseMultiplier(dow, h);
          const effectiveMult = clampSurgeMultiplier(rawCal, cfg);
          if (effectiveMult >= 1.3 && !bookedSlotSet.has(`${turf.id}|${dStr}|${h}`)) {
            const startTime = `${String(h).padStart(2, '0')}:00`;
            const timeLabel = this.formatHourLabel(startTime);
            const dayLabel = fullDayNames[dow];
            const extraPct = Math.round((effectiveMult - 1) * 100);
            warning = {
              turfId: turf.id,
              turfName: turf.name,
              dayLabel,
              timeLabel,
              startTime,
              currentMultiplier: effectiveMult,
              suggestedCap: 1.2,
              message: `${dayLabel} ${timeLabel} has +${extraPct}% extra price and no booking yet. Lower max extra to +20%?`,
            };
            break;
          }
        }
      }
    }

    const avgMultiplier =
      totalSurgeBookingsCount > 0
        ? Number((multiplierSum / totalSurgeBookingsCount).toFixed(2))
        : 1.0;

    return {
      success: true,
      data: {
        monthLabel,
        monthExtraEarned,
        totalExtraEarned,
        surgeBookingsCount,
        totalSurgeBookingsCount,
        avgMultiplier,
        realityCheck: {
          surgeBookedPercent,
          normalBookedPercent,
          bookedSurgeSlots,
          totalSurgeSlots,
          bookedNormalSlots,
          totalNormalSlots,
        },
        breakdownBySlot,
        warning,
        turfConfigs: selectedTurfs.map((t) => ({
          ...configMap.get(t.id)!,
          turfName: t.name,
        })),
      },
    };
  }
}
