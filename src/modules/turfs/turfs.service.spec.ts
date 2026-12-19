import { Test, TestingModule } from '@nestjs/testing';
import { TurfsService } from './turfs.service';
import { PrismaService } from '../../prisma/prisma.service';
import { CacheService } from '../../common/services/cache.service';
import { EmailService } from '../../common/email/email.service';
import { NotFoundException } from '@nestjs/common';
import { TurfPaymentPreference, SportsType } from '@prisma/client';

const mockPrisma = {
  ownerProfile: { findUnique: jest.fn() },
  turf: {
    findFirst: jest.fn(),
    create: jest.fn(),
    findMany: jest.fn(),
    findUnique: jest.fn(),
    update: jest.fn(),
    findFirstOrThrow: jest.fn(),
  },
  turfRating: { findUnique: jest.fn() },
};

const mockEmail = { sendReviewReport: jest.fn() };
const mockCacheGet = jest.fn();
const mockCacheSet = jest.fn();

describe('TurfsService', () => {
  let service: TurfsService;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        TurfsService,
        { provide: PrismaService, useValue: mockPrisma },
        {
          provide: CacheService,
          useValue: {
            get: mockCacheGet,
            set: mockCacheSet,
            del: jest.fn(),
            invalidate: jest.fn(),
          },
        },
        { provide: EmailService, useValue: mockEmail },
      ],
    }).compile();

    service = module.get<TurfsService>(TurfsService);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  describe('reportReview', () => {
    const review = {
      id: 'r1', turfId: 't1', rating: 1, review: 'bad words',
      turf: { name: 'Green Turf' },
      user: { userProfile: { name: 'Asha' } },
    };

    it('emails the moderation inbox once per reporter', async () => {
      mockPrisma.turfRating.findUnique.mockResolvedValue(review);
      mockCacheGet.mockResolvedValueOnce(undefined);

      const res = await service.reportReview('r1', 'auth-1', { reason: 'OFFENSIVE' });

      expect(res.success).toBe(true);
      expect(mockEmail.sendReviewReport).toHaveBeenCalledWith(
        expect.objectContaining({ reviewId: 'r1', reason: 'OFFENSIVE', turfName: 'Green Turf' }),
      );
      expect(mockCacheSet).toHaveBeenCalled();
    });

    it('does not email again for a repeat report', async () => {
      mockPrisma.turfRating.findUnique.mockResolvedValue(review);
      mockCacheGet.mockResolvedValueOnce(true);

      await service.reportReview('r1', 'auth-1', { reason: 'SPAM' });

      expect(mockEmail.sendReviewReport).not.toHaveBeenCalled();
    });

    it('throws when the review does not exist', async () => {
      mockPrisma.turfRating.findUnique.mockResolvedValue(null);
      await expect(
        service.reportReview('nope', 'auth-1', { reason: 'SPAM' }),
      ).rejects.toThrow(NotFoundException);
    });
  });

  describe('createTurf', () => {
    it('should successfully create a turf with single payment preference', async () => {
      mockPrisma.ownerProfile.findUnique.mockResolvedValue({
        id: 'owner-id',
        name: 'Owner Name',
      });
      mockPrisma.turf.findFirst.mockResolvedValue(null);
      mockPrisma.turf.create.mockResolvedValue({
        id: 'turf-id',
        name: 'Turf A',
        paymentPreferences: [TurfPaymentPreference.ADVANCE_PAYMENT],
      });

      const result = await service.createTurf('owner-auth-id', {
        name: 'Turf A',
        sportsType: SportsType.FOOTBALL,
        turfSize: '7v7',
        address: 'Thane, Mumbai',
        city: 'Mumbai',
        pincode: '400601',
        lat: 19.2,
        lng: 72.9,
        openTime: '06:00',
        closeTime: '23:00',
        minSlotDurationMins: 60,
        weekdayDayPrice: 1000,
        weekdayNightPrice: 1500,
        weekendDayPrice: 1200,
        weekendNightPrice: 1800,
        paymentPreferences: [TurfPaymentPreference.ADVANCE_PAYMENT],
      });

      expect(result.success).toBe(true);
      expect(result.data.paymentPreferences).toEqual([
        TurfPaymentPreference.ADVANCE_PAYMENT,
      ]);
      expect(mockPrisma.turf.create).toHaveBeenCalled();
    });
  });

  describe('updateTurf', () => {
    it('should successfully update a turf with payment preference', async () => {
      mockPrisma.ownerProfile.findUnique.mockResolvedValue({
        id: 'owner-id',
      });
      mockPrisma.turf.findUnique.mockResolvedValue({
        id: 'turf-id',
        ownerProfileId: 'owner-id',
      });
      mockPrisma.turf.update.mockResolvedValue({
        id: 'turf-id',
        paymentPreferences: [TurfPaymentPreference.FULL_CASH],
      });

      const result = await service.updateTurf('owner-auth-id', 'turf-id', {
        paymentPreferences: [TurfPaymentPreference.FULL_CASH],
      });

      expect(result.success).toBe(true);
      expect(result.data.paymentPreferences).toEqual([
        TurfPaymentPreference.FULL_CASH,
      ]);
      expect(mockPrisma.turf.update).toHaveBeenCalled();
    });
  });
});
