import { Test, TestingModule } from '@nestjs/testing';
import { AuthService } from './auth.service';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../../prisma/prisma.service';
import {
  BadRequestException,
  ConflictException,
  HttpException,
  NotFoundException,
  UnauthorizedException,
  ForbiddenException,
} from '@nestjs/common';
import { Role } from '@prisma/client';
import * as bcrypt from 'bcrypt';

import { CacheService } from '../../common/services/cache.service';
import { MetricsService } from '../../common/metrics/metrics.service';
import axios from 'axios';

jest.mock('axios');
jest.mock('bcrypt');

const mockPrisma = {
  auth: {
    findUnique: jest.fn(),
    create: jest.fn(),
    update: jest.fn(),
    delete: jest.fn(),
    deleteMany: jest.fn(),
    findMany: jest.fn(),
  },
  otpEntry: {
    create: jest.fn(),
    findFirst: jest.fn(),
    update: jest.fn(),
    deleteMany: jest.fn(),
  },
  session: {
    create: jest.fn(),
    findUnique: jest.fn(),
    update: jest.fn(),
    updateMany: jest.fn(),
  },
  userProfile: { findUnique: jest.fn(), create: jest.fn() },
  ownerProfile: { findUnique: jest.fn(), create: jest.fn() },
  turf: { findMany: jest.fn(), updateMany: jest.fn() },
  fcmDevice: { updateMany: jest.fn() },
  slotLock: { deleteMany: jest.fn() },
  $executeRaw: jest.fn(),
  $transaction: jest.fn(async (arg: any) => {
    if (typeof arg === 'function') {
      return arg(mockPrisma);
    }
    return Promise.all(arg);
  }),
};

const mockJwt = { sign: jest.fn().mockReturnValue('mocked.jwt.token') };
const mockConfig = { get: jest.fn((_key, def) => def ?? '7') };
const mockCache = {
  get: jest.fn(),
  set: jest.fn(),
  del: jest.fn(),
  invalidate: jest.fn(),
  checkSlidingWindowLimit: jest.fn(),
  setCooldown: jest.fn(),
};
const mockMetrics = {
  otpSentTotal: { inc: jest.fn() },
  otpVerifiedTotal: { inc: jest.fn() },
  loginTotal: { inc: jest.fn() },
  signupTotal: { inc: jest.fn() },
  logoutTotal: { inc: jest.fn() },
  refreshTokenTotal: { inc: jest.fn() },
  activeUsersGauge: { inc: jest.fn(), dec: jest.fn() },
};

describe('AuthService', () => {
  let service: AuthService;

  beforeEach(async () => {
    mockCache.get.mockReset();
    mockCache.set.mockReset();
    mockCache.invalidate.mockReset();

    mockCache.get.mockResolvedValue(undefined);
    mockCache.set.mockResolvedValue(undefined);
    mockCache.invalidate.mockResolvedValue(undefined);
    mockCache.checkSlidingWindowLimit.mockResolvedValue(false);
    mockCache.setCooldown.mockResolvedValue(true);

    (axios.post as jest.Mock).mockResolvedValue({ data: {} });
    mockJwt.sign.mockReturnValue('mocked.jwt.token');
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AuthService,
        { provide: PrismaService, useValue: mockPrisma },
        { provide: JwtService, useValue: mockJwt },
        { provide: ConfigService, useValue: mockConfig },
        { provide: CacheService, useValue: mockCache },
        { provide: MetricsService, useValue: mockMetrics },
      ],
    }).compile();

    service = module.get<AuthService>(AuthService);
  });

  afterEach(() => jest.clearAllMocks());

  describe('login()', () => {
    it('should create OTP entry in cache and return success payload', async () => {
      mockPrisma.auth.findUnique.mockResolvedValue(null);
      mockPrisma.auth.create.mockResolvedValue({
        id: 'auth-1',
        phone: '9876543210',
        isActive: true,
        role: Role.USER,
      });
      mockCache.set.mockResolvedValue(undefined);
      (bcrypt.hash as jest.Mock).mockResolvedValue('hashed-otp');

      const result = await service.login(
        { phone: '9876543210' },
        '127.0.0.1',
        'jest',
        Role.USER,
      );

      expect(result.success).toBe(true);
      expect(result.expiresIn).toBe(180);
      expect(mockPrisma.auth.create).toHaveBeenCalled();
      expect(mockCache.set).toHaveBeenCalled();
    });

    describe('review test account', () => {
      const withReviewEnv = () =>
        mockConfig.get.mockImplementation((key: string, def?: any) => {
          if (key === 'REVIEW_TEST_PHONE') return '9999900000';
          if (key === 'REVIEW_TEST_OTP') return '246810';
          return def ?? '7';
        });
      afterEach(() =>
        mockConfig.get.mockImplementation((_key: string, def?: any) => def ?? '7'),
      );

      it('uses the fixed OTP for the review number and skips SMS', async () => {
        withReviewEnv();
        mockPrisma.auth.findUnique.mockResolvedValue({
          id: 'auth-r', phone: '9999900000', isActive: true, role: Role.USER,
        });
        (bcrypt.hash as jest.Mock).mockResolvedValue('hashed-otp');
        const randomOtpSpy = jest.spyOn(service as any, 'generateOtp');

        await service.login({ phone: '9999900000' }, '', '', Role.USER);

        expect(bcrypt.hash).toHaveBeenCalledWith('246810', expect.anything());
        expect(randomOtpSpy).not.toHaveBeenCalled();
      });

      it('still uses a random OTP for other numbers', async () => {
        withReviewEnv();
        mockPrisma.auth.findUnique.mockResolvedValue({
          id: 'auth-1', phone: '9876543210', isActive: true, role: Role.USER,
        });
        (bcrypt.hash as jest.Mock).mockResolvedValue('hashed-otp');
        const genSpy = jest.spyOn(service as any, 'generateOtp');

        await service.login({ phone: '9876543210' }, '', '', Role.USER);

        expect(genSpy).toHaveBeenCalled();
        expect(bcrypt.hash).not.toHaveBeenCalledWith('246810', expect.anything());
      });

      it('reactivates the review account if a reviewer deleted it', async () => {
        withReviewEnv();
        mockPrisma.auth.findUnique.mockResolvedValue({
          id: 'auth-r', phone: '9999900000', isActive: false, deletedAt: new Date(), role: Role.USER,
        });
        mockPrisma.auth.update.mockResolvedValue({
          id: 'auth-r', phone: '9999900000', isActive: true, deletedAt: null, role: Role.USER,
        });
        (bcrypt.hash as jest.Mock).mockResolvedValue('hashed-otp');

        const res = await service.login({ phone: '9999900000' }, '', '', Role.USER);

        expect(res.success).toBe(true);
        expect(mockPrisma.auth.update).toHaveBeenCalledWith({
          where: { id: 'auth-r' },
          data: { isActive: true, deletedAt: null },
        });
      });
    });

    it('should throw UnauthorizedException if account is deactivated', async () => {
      mockPrisma.auth.findUnique.mockResolvedValue({
        id: 'auth-1',
        isActive: false,
        role: Role.USER,
      });

      await expect(
        service.login({ phone: '9876543210' }, '', '', Role.USER),
      ).rejects.toThrow(UnauthorizedException);
    });
  });

  describe('verifyOtp()', () => {
    it('should verify OTP, select role, and return JWT', async () => {
      mockPrisma.auth.findUnique.mockResolvedValueOnce({
        id: 'auth-1',
        phone: '9876543210',
        userProfile: null,
        ownerProfile: null,
      });
      mockCache.get.mockImplementation(async (key: string) => {
        if (key.startsWith('otp_verify_attempts:')) return null;
        return {
          code: 'hashed',
          attempts: 0,
          sessionToken: 'token',
        };
      });
      (bcrypt.compare as jest.Mock).mockResolvedValue(true);
      mockCache.invalidate.mockResolvedValue(undefined);
      mockCache.set.mockResolvedValue(undefined);
      mockPrisma.session.create.mockResolvedValue({ id: 'session-1' });
      mockPrisma.auth.update.mockResolvedValue({});

      const result = await service.verifyOtp(
        { phone: '9876543210', otp: '123456' },
        Role.USER,
      );

      expect(result.success).toBe(true);
      expect((result as any).accessToken).toBe('mocked.jwt.token');
      expect(result.role).toBe(Role.USER);
    });

    it('offers a restore instead of a session for an account pending deletion', async () => {
      const deletedAt = new Date('2026-12-01T00:00:00Z');
      mockPrisma.auth.findUnique.mockResolvedValueOnce({
        id: 'auth-1', phone: '9876543210', isActive: false, deletedAt,
        userProfile: {}, ownerProfile: null,
      });
      mockCache.get.mockImplementation(async (key: string) => {
        if (key.startsWith('otp_verify_attempts:')) return null;
        return { code: 'hashed', attempts: 0, sessionToken: 'token' };
      });
      (bcrypt.compare as jest.Mock).mockResolvedValue(true);

      const result: any = await service.verifyOtp(
        { phone: '9876543210', otp: '123456' },
        Role.USER,
      );

      expect(result.pendingDeletion).toBe(true);
      expect(result.restoreToken).toEqual(expect.any(String));
      expect(result.accessToken).toBeUndefined();
      expect(result.permanentDeletionAt).toEqual(new Date('2026-12-31T00:00:00Z'));
      expect(mockPrisma.session.create).not.toHaveBeenCalled();
    });

    it('should throw NotFoundException if account not found', async () => {
      mockPrisma.auth.findUnique.mockResolvedValue(null);

      await expect(
        service.verifyOtp({ phone: '9876543210', otp: '123456' }, Role.USER),
      ).rejects.toThrow(NotFoundException);
    });

    it('should throw NotFoundException if OTP not found in cache', async () => {
      mockPrisma.auth.findUnique.mockResolvedValue({
        id: 'auth-1',
        phone: '9876543210',
      });
      mockCache.get.mockImplementation(async (key: string) => null);

      await expect(
        service.verifyOtp({ phone: '9876543210', otp: '123456' }, Role.USER),
      ).rejects.toThrow(NotFoundException);
    });

    it('should throw UnauthorizedException if OTP invalid', async () => {
      mockPrisma.auth.findUnique.mockResolvedValue({
        id: 'auth-1',
        phone: '9876543210',
      });
      mockCache.get.mockImplementation(async (key: string) => {
        if (key.startsWith('otp_verify_attempts:')) return null;
        return {
          code: 'hashed',
          attempts: 0,
          sessionToken: 'token',
        };
      });
      (bcrypt.compare as jest.Mock).mockResolvedValue(false);
      mockCache.set.mockResolvedValue(undefined);

      await expect(
        service.verifyOtp({ phone: '9876543210', otp: '999999' }, Role.USER),
      ).rejects.toThrow(UnauthorizedException);
    });
  });

  describe('resendOtp()', () => {
    it('should resend OTP and reset expiry', async () => {
      mockPrisma.auth.findUnique.mockResolvedValue({
        id: 'auth-1',
        phone: '9876543210',
      });
      mockCache.get.mockImplementation(async (key: string) => {
        if (key.startsWith('otp_verify_attempts:')) return null;
        if (key.startsWith('otp_rate_limit:')) return 0;
        return {
          code: 'hashed',
          attempts: 0,
          sessionToken: 'token',
          lastResentAt: Date.now() - 70000,
          resendCount: 0,
        };
      });
      (bcrypt.hash as jest.Mock).mockResolvedValue('new-hashed');
      mockCache.set.mockResolvedValue(undefined);

      const result = await service.resendOtp({ phone: '9876543210' });
      expect(result.success).toBe(true);
    });

    it('should throw 429 if called within 60s', async () => {
      mockPrisma.auth.findUnique.mockResolvedValue({
        id: 'auth-1',
        phone: '9876543210',
      });
      mockCache.get.mockImplementation(async (key: string) => {
        if (key.startsWith('otp_verify_attempts:')) return null;
        if (key.startsWith('otp_rate_limit:')) return 0;
        return {
          code: 'hashed',
          attempts: 0,
          sessionToken: 'token',
          lastResentAt: Date.now() - 10000,
          resendCount: 0,
        };
      });

      await expect(service.resendOtp({ phone: '9876543210' })).rejects.toThrow(
        HttpException,
      );
    });
  });

  describe('logout()', () => {
    it('should revoke session', async () => {
      mockPrisma.session.findUnique.mockResolvedValue({
        id: 'session-1',
        revokedAt: null,
      });
      mockPrisma.session.update.mockResolvedValue({});

      const result = await service.logout('session-1');
      expect(result.success).toBe(true);
    });

    it('should throw if session already revoked', async () => {
      mockPrisma.session.findUnique.mockResolvedValue({
        id: 'session-1',
        revokedAt: new Date(),
      });

      await expect(service.logout('session-1')).rejects.toThrow(
        UnauthorizedException,
      );
    });
  });

  describe('deleteAccount()', () => {
    it('should soft delete: deactivate, revoke sessions, hide turfs', async () => {
      mockPrisma.auth.findUnique.mockResolvedValue({
        id: 'auth-1',
        isActive: true,
        deletedAt: null,
      });
      mockCache.get.mockResolvedValueOnce('token');

      const result = await service.deleteAccount('auth-1', {
        sessionToken: 'token',
      });

      expect(result.success).toBe(true);
      expect(mockPrisma.auth.delete).not.toHaveBeenCalled();
      expect(mockPrisma.auth.update).toHaveBeenCalledWith({
        where: { id: 'auth-1' },
        data: expect.objectContaining({
          isActive: false,
          deletedAt: expect.any(Date),
        }),
      });
      expect(mockPrisma.session.updateMany).toHaveBeenCalled();
      expect(mockPrisma.turf.updateMany).toHaveBeenCalled();
      const days =
        (result.permanentDeletionAt.getTime() - result.deletedAt.getTime()) /
        (24 * 60 * 60 * 1000);
      expect(days).toBe(30);
    });

    it('should reject without a verified OTP token', async () => {
      mockPrisma.auth.findUnique.mockResolvedValue({ id: 'auth-1' });
      mockCache.get.mockResolvedValueOnce('other-token');

      await expect(
        service.deleteAccount('auth-1', { sessionToken: 'token' }),
      ).rejects.toThrow(UnauthorizedException);
    });

    it('should throw NotFoundException if auth not found', async () => {
      mockPrisma.auth.findUnique.mockResolvedValue(null);

      await expect(
        service.deleteAccount('bad-id', { sessionToken: 'token' }),
      ).rejects.toThrow(NotFoundException);
    });
  });

  describe('restoreAccount()', () => {
    const deletedAt = new Date('2026-12-01T00:00:00Z');
    const pendingAuth = {
      id: 'auth-1', phone: '9876543210', isActive: false, deletedAt,
      userProfile: null, ownerProfile: {},
    };
    const token = '11111111-1111-4111-8111-111111111111';

    it('reactivates the account, restores its venues and signs in', async () => {
      mockPrisma.auth.findUnique.mockResolvedValue(pendingAuth);
      mockCache.get.mockResolvedValueOnce({ restoreToken: token, role: Role.OWNER });
      mockPrisma.session.create.mockResolvedValue({ id: 'session-1' });

      const result: any = await service.restoreAccount({ phone: '9876543210', restoreToken: token });

      expect(mockPrisma.auth.update).toHaveBeenCalledWith({
        where: { id: 'auth-1' },
        data: { isActive: true, deletedAt: null },
      });
      expect(mockPrisma.turf.updateMany).toHaveBeenCalledWith({
        where: { owner: { authId: 'auth-1' }, deletedAt },
        data: { deletedAt: null },
      });
      expect(result.restored).toBe(true);
      expect(result.accessToken).toBe('mocked.jwt.token');
      expect(result.role).toBe(Role.OWNER);
    });

    it('rejects a wrong or expired restore token', async () => {
      mockPrisma.auth.findUnique.mockResolvedValue(pendingAuth);
      mockCache.get.mockResolvedValueOnce(undefined);

      await expect(
        service.restoreAccount({ phone: '9876543210', restoreToken: token }),
      ).rejects.toThrow(UnauthorizedException);
      expect(mockPrisma.auth.update).not.toHaveBeenCalled();
    });
  });

  describe('login() for accounts pending deletion', () => {
    it('sends an OTP so the user can restore', async () => {
      mockPrisma.auth.findUnique.mockResolvedValue({
        id: 'auth-1', phone: '9876543210', isActive: false, deletedAt: new Date(), role: Role.USER,
      });
      (bcrypt.hash as jest.Mock).mockResolvedValue('hashed-otp');

      const res = await service.login({ phone: '9876543210' }, '', '', Role.USER);
      expect(res.success).toBe(true);
    });

    it('refuses to switch role on a deleted account', async () => {
      mockPrisma.auth.findUnique.mockResolvedValue({
        id: 'auth-1', phone: '9876543210', isActive: false, deletedAt: new Date(), role: Role.OWNER,
      });

      await expect(
        service.login({ phone: '9876543210' }, '', '', Role.USER),
      ).rejects.toThrow(ForbiddenException);
    });
  });

  describe('getLockStatus()', () => {
    it('reports whether an MPIN is set and locked', async () => {
      const future = new Date(Date.now() + 60_000);
      mockPrisma.auth.findUnique.mockResolvedValue({ mpinHash: 'h', mpinLockedUntil: future, isActive: true });

      const res = await service.getLockStatus('auth-1');

      expect(res).toEqual({ success: true, isMpinSet: true, isLocked: true, lockedUntil: future });
    });

    it('reports no MPIN for a fresh account', async () => {
      mockPrisma.auth.findUnique.mockResolvedValue({ mpinHash: null, mpinLockedUntil: null, isActive: true });

      const res = await service.getLockStatus('auth-1');

      expect(res).toEqual({ success: true, isMpinSet: false, isLocked: false, lockedUntil: null });
    });
  });

  describe('purgeDeletedAccounts()', () => {
    it('should hard delete only accounts past the 30-day window', async () => {
      mockPrisma.auth.findMany.mockResolvedValue([{ id: 'auth-old' }]);
      mockPrisma.turf.findMany.mockResolvedValue([]);
      mockPrisma.slotLock.deleteMany.mockResolvedValue({ count: 0 });
      mockPrisma.auth.deleteMany.mockResolvedValue({ count: 1 });

      const result = await service.purgeDeletedAccounts();

      const where = mockPrisma.auth.findMany.mock.calls[0][0].where;
      expect(where.isActive).toBe(false);
      const cutoffDays =
        (Date.now() - where.deletedAt.lte.getTime()) / (24 * 60 * 60 * 1000);
      expect(Math.round(cutoffDays)).toBe(30);
      expect(mockPrisma.auth.deleteMany).toHaveBeenCalledWith({
        where: { id: 'auth-old', isActive: false, deletedAt: { not: null } },
      });
      expect(result).toEqual({ purged: 1, found: 1 });
    });
  });

  describe('getMe()', () => {
    it('should return user with profile and payment', async () => {
      mockPrisma.auth.findUnique.mockResolvedValue({
        id: 'auth-1',
        role: Role.USER,
        isActive: true,
        userProfile: { name: 'Test User' },
        ownerProfile: null,
        payment: { upiId: 'test@upi' },
      });

      const result = await service.getMe('auth-1');
      expect(result.success).toBe(true);
      expect(result.data.profile).toEqual({ name: 'Test User' });
    });

    it('should throw NotFoundException if user not found', async () => {
      mockPrisma.auth.findUnique.mockResolvedValue(null);

      await expect(service.getMe('bad-id')).rejects.toThrow(NotFoundException);
    });
  });
});
