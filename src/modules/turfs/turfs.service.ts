import {
  Injectable,
  NotFoundException,
  ForbiddenException,
  Logger,
} from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { CacheService } from '../../common/services/cache.service';
import { EmailService } from '../../common/email/email.service';
import { ReportReviewDto } from './dto/report-review.dto';
import { CreateTurfDto } from '../owner-profile/dto/create-turf.dto';
import { UpdateTurfDto } from '../owner-profile/dto/update-turf.dto';
import {
  TurfStatus,
  SportsType,
  TurfPaymentPreference,
  BookingApprovalType,
} from '@prisma/client';

@Injectable()
export class TurfsService {
  private readonly logger = new Logger(TurfsService.name);
  constructor(
    private readonly prisma: PrismaService,
    private readonly cache: CacheService,
    private readonly email: EmailService,
  ) {}

  // Report a public review (Google Play UGC policy): emails the moderation inbox.
  async reportReview(reviewId: string, reporterAuthId: string, dto: ReportReviewDto) {
    const review = await this.prisma.turfRating.findUnique({
      where: { id: reviewId },
      include: {
        turf: { select: { name: true } },
        user: { include: { userProfile: { select: { name: true } } } },
      },
    });
    if (!review) {
      throw new NotFoundException('Review not found');
    }

    // One report per user per review; repeat reports are accepted silently.
    const dedupeKey = `review-report:${reviewId}:${reporterAuthId}`;
    if (await this.cache.get<boolean>(dedupeKey)) {
      return { success: true, message: 'Thanks, we have received your report.' };
    }

    await this.email.sendReviewReport({
      reviewId,
      turfName: review.turf?.name || review.turfId,
      reviewerName: review.user?.userProfile?.name || 'Anonymous',
      rating: review.rating,
      comment: review.review || '',
      reason: dto.reason,
      details: dto.details,
      reporterAuthId,
    });
    await this.cache.set(dedupeKey, true, 1000 * 60 * 60 * 24 * 30);

    return { success: true, message: 'Thanks, we have received your report.' };
  }

  // 1. Create a Turf
  async createTurf(authId: string, dto: CreateTurfDto) {
    const profile = await this.prisma.ownerProfile.findUnique({
      where: { authId },
    });

    if (!profile) throw new NotFoundException('Owner profile not found');
    if (!profile.name)
      throw new ForbiddenException('Please complete your owner profile first');

    // Guard against accidental duplicate submissions (double-click / retry race)
    // for the exact same turf payload within a short time window.
    const recentDuplicate = await this.prisma.turf.findFirst({
      where: {
        ownerProfileId: profile.id,
        deletedAt: null,
        name: dto.name,
        description: dto.description ?? null,
        sportsType: dto.sportsType,
        turfSize: dto.turfSize,
        address: dto.address,
        city: dto.city,
        pincode: dto.pincode,
        lat: dto.lat,
        lng: dto.lng,
        openTime: dto.openTime,
        closeTime: dto.closeTime,
        minSlotDurationMins: dto.minSlotDurationMins,
        floodLights: dto.floodLights ?? false,
        parking: dto.parking ?? false,
        washroom: dto.washroom ?? false,
        changingRoom: dto.changingRoom ?? false,
        drinkingWater: dto.drinkingWater ?? false,
        seatingArea: dto.seatingArea ?? false,
        cafeteria: dto.cafeteria ?? false,
        footballs: dto.footballs ?? false,
        cricketNets: dto.cricketNets ?? false,
        bibs: dto.bibs ?? false,
        goalPosts: dto.goalPosts ?? false,
        wifi: dto.wifi ?? false,
        cctv: dto.cctv ?? false,
        firstAid: dto.firstAid ?? false,
        weekdayDayPrice: dto.weekdayDayPrice,
        weekdayNightPrice: dto.weekdayNightPrice,
        status: TurfStatus.ACTIVE,
        weekendDayPrice: dto.weekendDayPrice,
        weekendNightPrice: dto.weekendNightPrice,
      },
      orderBy: { createdAt: 'desc' },
    });

    if (
      recentDuplicate &&
      Date.now() - recentDuplicate.createdAt.getTime() <= 30_000
    ) {
      return {
        success: true,
        message: 'Duplicate create request ignored',
        data: recentDuplicate,
      };
    }

    const turf = await this.prisma.turf.create({
      // @ts-ignore: IDE cache may still think groundDayUrl is required
      data: {
        ownerProfileId: profile.id,
        name: dto.name,
        description: dto.description,
        sportsType: dto.sportsType,
        turfSize: dto.turfSize,
        address: dto.address,
        city: dto.city,
        pincode: dto.pincode,
        lat: dto.lat,
        lng: dto.lng,
        openTime: dto.openTime,
        closeTime: dto.closeTime,
        minSlotDurationMins: dto.minSlotDurationMins,
        floodLights: dto.floodLights ?? false,
        parking: dto.parking ?? false,
        washroom: dto.washroom ?? false,
        changingRoom: dto.changingRoom ?? false,
        drinkingWater: dto.drinkingWater ?? false,
        seatingArea: dto.seatingArea ?? false,
        cafeteria: dto.cafeteria ?? false,
        footballs: dto.footballs ?? false,
        cricketNets: dto.cricketNets ?? false,
        bibs: dto.bibs ?? false,
        goalPosts: dto.goalPosts ?? false,
        wifi: dto.wifi ?? false,
        cctv: dto.cctv ?? false,
        firstAid: dto.firstAid ?? false,
        weekdayDayPrice: dto.weekdayDayPrice,
        weekdayNightPrice: dto.weekdayNightPrice,
        weekendDayPrice: dto.weekendDayPrice,
        weekendNightPrice: dto.weekendNightPrice,
        ...(dto.paymentPreferences !== undefined && {
          paymentPreferences: dto.paymentPreferences,
        }),
        ...(dto.bookingApprovalType !== undefined && {
          bookingApprovalType: dto.bookingApprovalType,
        }),
      },
    });

    // Invalidate turf list caches
    await this.cache.invalidate('turfs:all');
    await this.cache.invalidate('home:activeTurfs');

    return {
      success: true,
      message: 'Turf created successfully',
      data: turf,
    };
  }

  // 2. Get Nearby Turfs (Haversine distance calculation)
  async getNearbyTurfs(
    userLat: number,
    userLng: number,
    radiusKm: number,
    page: number = 1,
    limit: number = 50,
  ) {
    const offset = (page - 1) * limit;
    const rawIds = await this.prisma.$queryRaw<
      { id: string; distanceKm: number }[]
    >`
      SELECT * FROM (
        SELECT id,
          (6371 * acos(
            least(1.0, cos(radians(${userLat})) * cos(radians(lat)) *
            cos(radians(lng) - radians(${userLng})) +
            sin(radians(${userLat})) * sin(radians(lat)))
          )) AS "distanceKm"
        FROM "Turf"
        WHERE status = 'ACTIVE' AND "deletedAt" IS NULL
      ) AS t
      WHERE t."distanceKm" <= ${radiusKm}
      ORDER BY t."distanceKm" ASC
      LIMIT ${limit} OFFSET ${offset}
    `;

    if (!rawIds.length) {
      return { success: true, count: 0, radiusKm, data: [] };
    }

    const ids = rawIds.map((r) => r.id);
    const turfs = await this.prisma.turf.findMany({
      where: { id: { in: ids } },
      include: {
        owner: { select: { name: true, contactNumber: true } },
      },
    });

    const turfsWithDistance = turfs
      .map((turf) => {
        const distanceInfo = rawIds.find((r) => r.id === turf.id);
        return {
          ...turf,
          distanceKm: distanceInfo
            ? parseFloat(Number(distanceInfo.distanceKm).toFixed(2))
            : 0,
          images: [
            turf.entranceUrl,
            turf.groundDayUrl,
            turf.groundNightUrl,
          ].filter(Boolean),
          rating:
            typeof turf.averageRating === 'number'
              ? Math.round(turf.averageRating * 10) / 10
              : 0,
          reviewCount: turf.totalReviews ?? 0,
        };
      })
      .sort((a, b) => (a.distanceKm ?? 0) - (b.distanceKm ?? 0));

    return {
      success: true,
      count: turfsWithDistance.length,
      radiusKm,
      data: turfsWithDistance,
    };
  }

  // 3. Get All My Turfs (for Owners)
  async getMyTurfs(authId: string) {
    const profile = await this.prisma.ownerProfile.findUnique({
      where: { authId },
    });

    if (!profile) throw new NotFoundException('Owner profile not found');

    const turfs = await this.prisma.turf.findMany({
      where: { ownerProfileId: profile.id, deletedAt: null },
      orderBy: { createdAt: 'desc' },
    });

    return {
      success: true,
      data: turfs,
    };
  }

  // 3. Update Turf
  async updateTurf(authId: string, turfId: string, dto: UpdateTurfDto) {
    const profile = await this.prisma.ownerProfile.findUnique({
      where: { authId },
    });

    if (!profile) throw new NotFoundException('Owner profile not found');

    const turf = await this.prisma.turf.findUnique({ where: { id: turfId } });
    if (!turf) throw new NotFoundException('Turf not found');
    if (turf.ownerProfileId !== profile.id)
      throw new ForbiddenException('You are not allowed to update this turf');

    const updated = await this.prisma.turf.update({
      where: { id: turfId },
      data: {
        ...(dto.name !== undefined && { name: dto.name }),
        ...(dto.description !== undefined && { description: dto.description }),
        ...(dto.sportsType !== undefined && { sportsType: dto.sportsType }),
        ...(dto.turfSize !== undefined && { turfSize: dto.turfSize }),
        ...(dto.address !== undefined && { address: dto.address }),
        ...(dto.city !== undefined && { city: dto.city }),
        ...(dto.pincode !== undefined && { pincode: dto.pincode }),
        ...(dto.lat !== undefined && { lat: dto.lat }),
        ...(dto.lng !== undefined && { lng: dto.lng }),
        ...(dto.openTime !== undefined && { openTime: dto.openTime }),
        ...(dto.closeTime !== undefined && { closeTime: dto.closeTime }),
        ...(dto.minSlotDurationMins !== undefined && {
          minSlotDurationMins: dto.minSlotDurationMins,
        }),
        ...(dto.floodLights !== undefined && { floodLights: dto.floodLights }),
        ...(dto.parking !== undefined && { parking: dto.parking }),
        ...(dto.washroom !== undefined && { washroom: dto.washroom }),
        ...(dto.changingRoom !== undefined && {
          changingRoom: dto.changingRoom,
        }),
        ...(dto.drinkingWater !== undefined && {
          drinkingWater: dto.drinkingWater,
        }),
        ...(dto.seatingArea !== undefined && { seatingArea: dto.seatingArea }),
        ...(dto.cafeteria !== undefined && { cafeteria: dto.cafeteria }),
        ...(dto.footballs !== undefined && { footballs: dto.footballs }),
        ...(dto.cricketNets !== undefined && { cricketNets: dto.cricketNets }),
        ...(dto.bibs !== undefined && { bibs: dto.bibs }),
        ...(dto.goalPosts !== undefined && { goalPosts: dto.goalPosts }),
        ...(dto.wifi !== undefined && { wifi: dto.wifi }),
        ...(dto.cctv !== undefined && { cctv: dto.cctv }),
        ...(dto.firstAid !== undefined && { firstAid: dto.firstAid }),
        ...(dto.weekdayDayPrice !== undefined && {
          weekdayDayPrice: dto.weekdayDayPrice,
        }),
        ...(dto.weekdayNightPrice !== undefined && {
          weekdayNightPrice: dto.weekdayNightPrice,
        }),
        ...(dto.weekendDayPrice !== undefined && {
          weekendDayPrice: dto.weekendDayPrice,
        }),
        ...(dto.weekendNightPrice !== undefined && {
          weekendNightPrice: dto.weekendNightPrice,
        }),
        ...(dto.paymentPreferences !== undefined && {
          paymentPreferences: dto.paymentPreferences,
        }),
        ...(dto.bookingApprovalType !== undefined && {
          bookingApprovalType: dto.bookingApprovalType,
        }),
      },
    });

    // Invalidate turf caches
    await this.cache.invalidate(`turf:${turfId}`);
    await this.cache.invalidate('turfs:all');
    await this.cache.invalidate('home:activeTurfs');

    return {
      success: true,
      message: 'Turf updated successfully',
      data: updated,
    };
  }

  // 4. Update Turf Status
  async updateTurfStatus(authId: string, turfId: string, status: TurfStatus) {
    const profile = await this.prisma.ownerProfile.findUnique({
      where: { authId },
    });

    if (!profile) throw new NotFoundException('Owner profile not found');

    const turf = await this.prisma.turf.findUnique({ where: { id: turfId } });
    if (!turf) throw new NotFoundException('Turf not found');
    if (turf.ownerProfileId !== profile.id)
      throw new ForbiddenException('You are not allowed to update this turf');

    const updated = await this.prisma.turf.update({
      where: { id: turfId },
      data: { status },
    });

    // Invalidate turf caches
    await this.cache.invalidate(`turf:${turfId}`);
    await this.cache.invalidate('turfs:all');
    await this.cache.invalidate('home:activeTurfs');

    return {
      success: true,
      message: `Turf status updated to ${status}`,
      data: { id: updated.id, status: updated.status },
    };
  }

  // 5. Get Turf Details (Consumer View) — cached for 2 minutes
  async getTurfDetails(turfId: string, authId?: string) {
    if (authId) {
      // Record view asynchronously (don't block the response)
      (this.prisma as any).recentView
        .upsert({
          where: { userId_turfId: { userId: authId, turfId } },
          create: { userId: authId, turfId },
          update: { viewedAt: new Date() },
        })
        .catch((err) =>
          this.logger.error(`Failed to record recent view: ${err.message}`),
        );
    }

    return this.cache.getOrSet(
      `turf:${turfId}`,
      async () => {
        const [turf, ratingAgg, reviewsData] = await Promise.all([
          this.prisma.turf.findUnique({
            where: { id: turfId },
            include: {
              owner: {
                select: {
                  name: true,
                  contactNumber: true,
                },
              },
            },
          }),
          this.prisma.turfRating.aggregate({
            where: { turfId },
            _avg: { rating: true },
            _count: { rating: true },
          }),
          this.prisma.turfRating.findMany({
            where: { turfId, review: { not: null } },
            include: {
              user: {
                include: { userProfile: { select: { name: true } } },
              },
            },
            orderBy: { createdAt: 'desc' },
            take: 10,
          }),
        ]);

        if (!turf) {
          throw new NotFoundException('Turf not found');
        }

        const customerReviews = reviewsData.map((r) => ({
          id: r.id,
          reviewerName: r.user?.userProfile?.name || 'Anonymous',
          rating: r.rating,
          comment: r.review,
          createdAt: r.createdAt,
        }));

        const rating = ratingAgg._avg.rating
          ? parseFloat(ratingAgg._avg.rating.toFixed(1))
          : 0;

        return {
          ...turf,
          images: [
            turf.entranceUrl,
            turf.groundDayUrl,
            turf.groundNightUrl,
          ].filter(Boolean),
          rating,
          reviewCount: ratingAgg._count.rating,
          rules: [
            'No smoking inside the turf',
            'Wear proper non-marking sports shoes',
            'Please arrive 10 minutes before your slot',
          ],
          customerReviews,
        };
      },
      1000 * 60 * 2, // 2-minute TTL
    );
  }

  async listAllTurfs(page: number = 1, limit: number = 50) {
    const skip = (page - 1) * limit;
    return this.cache.getOrSet(
      `turfs:all:${page}:${limit}`,
      async () => {
        const [turfs, total] = await Promise.all([
          this.prisma.turf.findMany({
            where: {
              status: 'ACTIVE',
              deletedAt: null,
            },
            include: {
              owner: {
                select: {
                  name: true,
                  contactNumber: true,
                },
              },
            },
            orderBy: { createdAt: 'desc' },
            skip,
            take: limit,
          }),
          this.prisma.turf.count({
            where: {
              status: 'ACTIVE',
              deletedAt: null,
            },
          }),
        ]);

        const formatted = turfs.map((turf) => ({
          ...turf,
          images: [
            turf.entranceUrl,
            turf.groundDayUrl,
            turf.groundNightUrl,
          ].filter(Boolean),
          rating:
            typeof turf.averageRating === 'number'
              ? Math.round(turf.averageRating * 10) / 10
              : 0,
          reviewCount: turf.totalReviews ?? 0,
        }));

        return {
          success: true,
          count: formatted.length,
          data: formatted,
          meta: {
            total,
            page,
            limit,
            totalPages: Math.ceil(total / limit),
          },
        };
      },
      1000 * 60 * 3, // 3-minute TTL
    );
  }

  // 6. Basic Search
  async searchTurfs(q: string, page: number = 1, limit: number = 50) {
    const skip = (page - 1) * limit;
    const [turfs, total] = await Promise.all([
      this.prisma.turf.findMany({
        where: {
          status: 'ACTIVE',
          deletedAt: null,
          OR: [
            { name: { contains: q, mode: 'insensitive' } },
            { city: { contains: q, mode: 'insensitive' } },
            { address: { contains: q, mode: 'insensitive' } },
            { pincode: { contains: q, mode: 'insensitive' } },
          ],
        },
        include: {
          owner: { select: { name: true, contactNumber: true } },
        },
        orderBy: { createdAt: 'desc' },
        skip,
        take: limit,
      }),
      this.prisma.turf.count({
        where: {
          status: 'ACTIVE',
          deletedAt: null,
          OR: [
            { name: { contains: q, mode: 'insensitive' } },
            { city: { contains: q, mode: 'insensitive' } },
            { address: { contains: q, mode: 'insensitive' } },
            { pincode: { contains: q, mode: 'insensitive' } },
          ],
        },
      }),
    ]);

    const formatted = turfs.map((turf) => ({
      ...turf,
      images: [turf.entranceUrl, turf.groundDayUrl, turf.groundNightUrl].filter(
        Boolean,
      ),
      rating:
        typeof turf.averageRating === 'number'
          ? Math.round(turf.averageRating * 10) / 10
          : 0,
      reviewCount: turf.totalReviews ?? 0,
    }));

    return {
      success: true,
      count: formatted.length,
      data: formatted,
      meta: {
        total,
        page,
        limit,
        totalPages: Math.ceil(total / limit),
      },
    };
  }

  // 7. Advanced Filtration
  async filterTurfs(params: {
    city?: string;
    sportsType?: SportsType;
    minPrice?: number;
    maxPrice?: number;
    sortBy?: 'price_low' | 'price_high' | 'distance' | 'popular' | 'newest';
    userLat?: number;
    userLng?: number;
    page?: number;
    limit?: number;
  }) {
    const { city, sportsType, minPrice, maxPrice, sortBy, userLat, userLng } =
      params;
    const page = params.page || 1;
    const limit = params.limit || 50;
    const skip = (page - 1) * limit;

    const where: any = {
      status: 'ACTIVE',
      deletedAt: null,
    };

    if (city) {
      where.OR = [
        { city: { contains: city, mode: 'insensitive' } },
        { address: { contains: city, mode: 'insensitive' } },
        { pincode: { contains: city, mode: 'insensitive' } },
      ];
    }

    if (sportsType) {
      where.sportsType = (sportsType as string).toUpperCase();
    }

    if (minPrice !== undefined || maxPrice !== undefined) {
      where.weekdayDayPrice = {};
      if (minPrice !== undefined) where.weekdayDayPrice.gte = minPrice;
      if (maxPrice !== undefined) where.weekdayDayPrice.lte = maxPrice;
    }

    let prismaOrderBy: any = { createdAt: 'desc' };
    if (sortBy === 'price_low') prismaOrderBy = { weekdayDayPrice: 'asc' };
    else if (sortBy === 'price_high')
      prismaOrderBy = { weekdayDayPrice: 'desc' };
    else if (sortBy === 'popular')
      prismaOrderBy = { savedByUsers: { _count: 'desc' } };
    else if (sortBy === 'newest') prismaOrderBy = { createdAt: 'desc' };

    const [turfs, total] = await Promise.all([
      this.prisma.turf.findMany({
        where,
        include: {
          owner: { select: { name: true, contactNumber: true } },
        },
        orderBy: sortBy === 'distance' ? undefined : prismaOrderBy,
        skip: sortBy === 'distance' ? undefined : skip,
        take: sortBy === 'distance' ? 200 : limit,
      }),
      this.prisma.turf.count({ where }),
    ]);

    const haversine = (
      lat1: number,
      lng1: number,
      lat2: number,
      lng2: number,
    ): number => {
      const R = 6371;
      const dLat = ((lat2 - lat1) * Math.PI) / 180;
      const dLng = ((lng2 - lng1) * Math.PI) / 180;
      const a =
        Math.sin(dLat / 2) * Math.sin(dLat / 2) +
        Math.cos((lat1 * Math.PI) / 180) *
          Math.cos((lat2 * Math.PI) / 180) *
          Math.sin(dLng / 2) *
          Math.sin(dLng / 2);
      const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
      return R * c;
    };

    let formatted = turfs.map((turf) => {
      let distanceKm: number | undefined;
      if (
        userLat !== undefined &&
        userLng !== undefined &&
        turf.lat &&
        turf.lng
      ) {
        distanceKm = parseFloat(
          haversine(userLat, userLng, turf.lat, turf.lng).toFixed(2),
        );
      }

      return {
        ...turf,
        distanceKm,
        images: [
          turf.entranceUrl,
          turf.groundDayUrl,
          turf.groundNightUrl,
        ].filter(Boolean),
        rating:
          typeof turf.averageRating === 'number'
            ? Math.round(turf.averageRating * 10) / 10
            : 0,
        reviewCount: turf.totalReviews ?? 0,
      };
    });

    if (
      sortBy === 'distance' &&
      userLat !== undefined &&
      userLng !== undefined
    ) {
      formatted = formatted
        .filter((t) => t.distanceKm !== undefined)
        .sort((a, b) => (a.distanceKm || 0) - (b.distanceKm || 0))
        .slice(skip, skip + limit);
    }

    return {
      success: true,
      count: formatted.length,
      data: formatted,
      meta: {
        total,
        page,
        limit,
        totalPages: Math.ceil(total / limit),
      },
    };
  }

  // 8. Remove/Soft Delete Turf
  async removeTurf(authId: string, turfId: string) {
    const profile = await this.prisma.ownerProfile.findUnique({
      where: { authId },
    });

    if (!profile) throw new NotFoundException('Owner profile not found');

    const turf = await this.prisma.turf.findUnique({ where: { id: turfId } });
    if (!turf) throw new NotFoundException('Turf not found');
    if (turf.ownerProfileId !== profile.id)
      throw new ForbiddenException('You are not allowed to delete this turf');

    await this.prisma.turf.update({
      where: { id: turfId },
      data: {
        status: TurfStatus.INACTIVE,
        deletedAt: new Date(),
      },
    });

    // Invalidate turf caches
    await this.cache.invalidate(`turf:${turfId}`);
    await this.cache.invalidate('turfs:all');
    await this.cache.invalidate('home:activeTurfs');

    return {
      success: true,
      message: 'Turf deleted successfully',
    };
  }

  async getDistinctCities() {
    const results = await this.prisma.turf.findMany({
      where: { status: 'ACTIVE' },
      select: { city: true },
      distinct: ['city'],
      orderBy: { city: 'asc' },
    });
    return results.map((r) => r.city).filter(Boolean);
  }
}
