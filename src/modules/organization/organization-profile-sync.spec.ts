import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import {
  OrganizationService,
  parseCharterCapital,
  parseIndustryTags,
  resolveCompanyType,
} from './organization.service';
import { ContextGroup, ContextStatus } from '@prisma/client';

describe('OrganizationService - Business Profile Atomic Sync', () => {
  const baseOrg = {
    id: 'org-1',
    name: 'CÔNG TY TNHH MTV FAS VĨNH LONG',
    taxCode: '1501145079',
    legalType: 'Công ty TNHH Một thành viên',
    industry: 'TAG_FNB',
    employeeCount: 20,
    address: 'Vĩnh Long',
    representativeName: 'Nguyễn Trung Hậu',
    hasOnlineSales: false,
    updatedAt: new Date('2026-12-01T08:00:00Z'),
  };

  function createMockPrisma() {
    const tx = {
      organization: {
        findUnique: jest.fn(),
        update: jest.fn(),
      },
      user: {
        findUnique: jest.fn(),
      },
      contextFact: {
        findMany: jest.fn(),
        update: jest.fn(),
        create: jest.fn(),
      },
    };

    const prisma = {
      organization: {
        findUnique: jest.fn(),
      },
      contextFact: {
        findMany: jest.fn(),
      },
      $transaction: jest.fn((cb: (client: typeof tx) => unknown) => cb(tx)),
    };

    return { prisma, tx };
  }

  describe('Pure helper parsers', () => {
    it('parses charterCapital formats accurately', () => {
      expect(parseCharterCapital('5.000.000 VNĐ')).toBe(5000000);
      expect(parseCharterCapital('1,5 tỷ')).toBe(1500000000);
      expect(parseCharterCapital('250 triệu')).toBe(250000000);
      expect(parseCharterCapital('')).toBe(0);
    });

    it('parses canonical and legacy industry tags without duplicates', () => {
      expect(parseIndustryTags('TAG_FNB, TAG_ECOMMERCE, TAG_FNB')).toEqual([
        'TAG_FNB',
        'TAG_ECOMMERCE',
      ]);
      expect(parseIndustryTags('Dịch vụ ăn uống, Bán lẻ & Thương mại điện tử (Online)')).toEqual([
        'TAG_FNB',
        'TAG_ECOMMERCE',
      ]);
    });

    it('resolves the 2 supported company type tags and Vietnamese labels bidirectionally', () => {
      expect(resolveCompanyType('TAG_TNHH_1TV')).toEqual({
        companyTypeTag: 'TAG_TNHH_1TV',
        legalType: 'Công ty TNHH Một thành viên',
      });
      expect(resolveCompanyType(undefined, 'Công ty TNHH Hai thành viên trở lên')).toEqual({
        companyTypeTag: 'TAG_TNHH_2TV',
        legalType: 'Công ty TNHH Hai thành viên trở lên',
      });
    });
  });

  describe('getBusinessProfile', () => {
    it('hydrates structured business profile from Organization and ContextFact', async () => {
      const { prisma } = createMockPrisma();
      prisma.organization.findUnique.mockResolvedValue(baseOrg);
      prisma.contextFact.findMany.mockResolvedValue([
        {
          id: 'f-cap',
          key: 'charter_capital',
          currentValue: '5.000.000 VNĐ',
          updatedAt: new Date('2026-12-01T08:00:00Z'),
        },
        {
          id: 'f-emp',
          key: 'employee_scale',
          currentValue: '35 nhân sự',
          updatedAt: new Date('2026-12-01T09:00:00Z'), // newer than org.updatedAt
        },
        {
          id: 'f-ind',
          key: 'industry_tags',
          currentValue: 'TAG_FNB, TAG_ECOMMERCE',
          updatedAt: new Date('2026-12-01T08:00:00Z'),
        },
      ]);

      const service = new OrganizationService(prisma as never);
      const profile = await service.getBusinessProfile('org-1');

      expect(profile).toMatchObject({
        organizationId: 'org-1',
        name: 'CÔNG TY TNHH MTV FAS VĨNH LONG',
        taxCode: '1501145079',
        companyTypeTag: 'TAG_TNHH_1TV',
        legalType: 'Công ty TNHH Một thành viên',
        charterCapital: 5000000,
        employeeCount: 35,
        industryTags: ['TAG_FNB', 'TAG_ECOMMERCE'],
      });
    });

    it('throws NotFoundException when organization does not exist', async () => {
      const { prisma } = createMockPrisma();
      prisma.organization.findUnique.mockResolvedValue(null);

      const service = new OrganizationService(prisma as never);
      await expect(service.getBusinessProfile('missing')).rejects.toThrow(NotFoundException);
    });
  });

  describe('updateBusinessProfile', () => {
    it('atomically updates Organization and all 5 ContextFacts, writing history only on changed values', async () => {
      const { prisma, tx } = createMockPrisma();
      tx.organization.findUnique.mockResolvedValue(baseOrg);
      tx.user.findUnique.mockResolvedValue({ name: 'Nguyễn Trung Hậu', email: 'hau@test.com' });
      tx.contextFact.findMany.mockResolvedValue([
        { id: 'f1', key: 'tax_code', currentValue: '1501145079 - CÔNG TY TNHH MTV FAS VĨNH LONG' },
        { id: 'f2', key: 'company_type_tag', currentValue: 'Công ty TNHH Một thành viên' },
        { id: 'f3', key: 'charter_capital', currentValue: '5.000.000 VNĐ' },
        { id: 'f4', key: 'employee_scale', currentValue: '20 nhân sự' },
        { id: 'f5', key: 'industry_tags', currentValue: 'TAG_FNB' },
      ]);
      tx.organization.update.mockResolvedValue({
        ...baseOrg,
        employeeCount: 45,
        industry: 'TAG_FNB, TAG_ECOMMERCE',
      });
      tx.contextFact.update.mockResolvedValue({});

      const service = new OrganizationService(prisma as never);
      const res = await service.updateBusinessProfile('org-1', 'user-1', {
        employeeCount: 45,
        industryTags: ['TAG_FNB', 'TAG_ECOMMERCE'],
      });

      expect(tx.organization.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'org-1' },
          data: expect.objectContaining({
            employeeCount: 45,
            industry: 'TAG_FNB, TAG_ECOMMERCE',
          }),
        }),
      );

      expect(tx.contextFact.update).toHaveBeenCalledTimes(5);
      // Unchanged tax_code and charter_capital should NOT append history
      const taxCall = tx.contextFact.update.mock.calls.find(
        (call) => call[0].where.id === 'f1',
      )?.[0];
      expect(taxCall.data.history).toBeUndefined();
      const capitalCall = tx.contextFact.update.mock.calls.find(
        (call) => call[0].where.id === 'f3',
      )?.[0];
      expect(capitalCall.data.history).toBeUndefined();

      // Changed employee_scale SHOULD append history
      const empCall = tx.contextFact.update.mock.calls.find(
        (call) => call[0].where.id === 'f4',
      )?.[0];
      expect(empCall.data.currentValue).toBe('45 nhân sự');
      expect(empCall.data.history).toEqual({
        create: {
          value: '45 nhân sự',
          changedBy: 'Nguyễn Trung Hậu',
          note: 'Cập nhật từ Hồ sơ doanh nghiệp',
        },
      });

      expect(res.syncedFactsCount).toBe(5);
      expect(res.businessProfile).toMatchObject({
        charterCapital: 5000000,
        employeeCount: 45,
        industryTags: ['TAG_FNB', 'TAG_ECOMMERCE'],
      });
    });

    it('creates missing ContextFact records when org has no survey facts yet', async () => {
      const { prisma, tx } = createMockPrisma();
      tx.organization.findUnique.mockResolvedValue(baseOrg);
      tx.user.findUnique.mockResolvedValue({ name: 'Chủ DN', email: 'owner@test.com' });
      tx.contextFact.findMany.mockResolvedValue([]);
      tx.organization.update.mockResolvedValue({
        ...baseOrg,
        employeeCount: 30,
      });
      tx.contextFact.create.mockResolvedValue({});

      const service = new OrganizationService(prisma as never);
      const res = await service.updateBusinessProfile('org-1', 'user-1', {
        employeeCount: 30,
      });

      expect(tx.contextFact.create).toHaveBeenCalledTimes(5);
      expect(tx.contextFact.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            organizationId: 'org-1',
            key: 'company_type_tag',
            group: ContextGroup.boi_canh_co_so,
            status: ContextStatus.confirmed,
            currentValue: 'Công ty TNHH Một thành viên',
          }),
        }),
      );
      expect(res.syncedFactsCount).toBe(5);
    });

    it('rejects changing immutable fields (taxCode, name, companyTypeTag, charterCapital) on business-profile update', async () => {
      const { prisma, tx } = createMockPrisma();
      tx.organization.findUnique.mockResolvedValue(baseOrg);
      tx.user.findUnique.mockResolvedValue({ name: 'Chủ DN', email: 'owner@test.com' });
      tx.contextFact.findMany.mockResolvedValue([
        { id: 'f3', key: 'charter_capital', currentValue: '5.000.000 VNĐ' },
      ]);

      const service = new OrganizationService(prisma as never);
      await expect(
        service.updateBusinessProfile('org-1', 'user-1', { taxCode: '0309999999' }),
      ).rejects.toThrow(BadRequestException);

      await expect(
        service.updateBusinessProfile('org-1', 'user-1', { name: 'CÔNG TY ĐỔI TÊN' }),
      ).rejects.toThrow(BadRequestException);

      await expect(
        service.updateBusinessProfile('org-1', 'user-1', { companyTypeTag: 'TAG_TNHH_2TV' }),
      ).rejects.toThrow(BadRequestException);

      await expect(
        service.updateBusinessProfile('org-1', 'user-1', { charterCapital: 99000000 }),
      ).rejects.toThrow(BadRequestException);
    });

    it('rejects unsupported industryTags outside project scope', async () => {
      const { prisma, tx } = createMockPrisma();
      tx.organization.findUnique.mockResolvedValue(baseOrg);
      tx.user.findUnique.mockResolvedValue({ name: 'Chủ DN', email: 'owner@test.com' });
      tx.contextFact.findMany.mockResolvedValue([]);

      const service = new OrganizationService(prisma as never);
      await expect(
        service.updateBusinessProfile('org-1', 'user-1', { industryTags: ['TAG_CONSTRUCTION'] }),
      ).rejects.toThrow(BadRequestException);
    });

    it('throws ConflictException when allowImmutableIdentityFields changes taxCode to a duplicate', async () => {
      const { prisma, tx } = createMockPrisma();
      tx.organization.findUnique
        .mockResolvedValueOnce(baseOrg)
        .mockResolvedValueOnce({ id: 'org-other', name: 'CÔNG TY KHÁC' });
      tx.user.findUnique.mockResolvedValue({ name: 'Chủ DN', email: 'owner@test.com' });
      tx.contextFact.findMany.mockResolvedValue([]);

      const service = new OrganizationService(prisma as never);
      await expect(
        service.updateBusinessProfile(
          'org-1',
          'user-1',
          { taxCode: '0309999999' },
          { allowImmutableIdentityFields: true },
        ),
      ).rejects.toThrow(ConflictException);
      expect(tx.organization.update).not.toHaveBeenCalled();
    });

    it('throws BadRequestException when allowImmutableIdentityFields receives blank taxCode', async () => {
      const { prisma, tx } = createMockPrisma();
      tx.organization.findUnique.mockResolvedValue(baseOrg);
      tx.user.findUnique.mockResolvedValue({ name: 'Chủ DN', email: 'owner@test.com' });
      tx.contextFact.findMany.mockResolvedValue([]);

      const service = new OrganizationService(prisma as never);
      await expect(
        service.updateBusinessProfile(
          'org-1',
          'user-1',
          { taxCode: '   ' },
          { allowImmutableIdentityFields: true },
        ),
      ).rejects.toThrow(BadRequestException);
    });
  });
});
