import { describe, expect, it } from 'vitest';
import {
  addMobilityMemberSchema,
  createMobilityCaseSchema,
  createMobilityEventSchema,
  mobilityCaseListQuerySchema,
  mobilityCoordinatorParamsSchema,
  mobilityTaskActionSchema,
  updateMobilityCaseSchema,
} from './mobility';

const ID = '00000000-0000-4000-8000-000000000001';

describe('外派 schema', () => {
  it('新增成員附帶證件號碼被拒絕，而不是被靜默丟棄', () => {
    const result = addMobilityMemberSchema.safeParse({
      relation: 'spouse',
      name: '王小美',
      passportNo: 'X1234567',
    });
    expect(result.success).toBe(false);
  });

  it('新增成員不能是本人：本人由系統隨案件建立', () => {
    expect(addMobilityMemberSchema.safeParse({ relation: 'self', name: 'A' }).success).toBe(false);
    expect(addMobilityMemberSchema.safeParse({ relation: 'child', name: 'A' }).success).toBe(true);
  });

  it('標記卡關未填原因被拒絕，空白原因同樣視為未填', () => {
    expect(mobilityTaskActionSchema.safeParse({ action: 'block' }).success).toBe(false);
    expect(mobilityTaskActionSchema.safeParse({ action: 'block', reason: '   ' }).success).toBe(
      false,
    );
    expect(
      mobilityTaskActionSchema.safeParse({ action: 'block', reason: '等待入管回覆' }).success,
    ).toBe(true);
    expect(mobilityTaskActionSchema.safeParse({ action: 'complete' }).success).toBe(true);
  });

  it('事件時刻 24:00 被拒絕，未提供時為 null', () => {
    const base = { type: 'arrival', occurredOn: '2027-04-01', memberIds: [ID] };
    expect(createMobilityEventSchema.safeParse({ ...base, occurredTime: '24:00' }).success).toBe(
      false,
    );
    const parsed = createMobilityEventSchema.parse(base);
    expect(parsed.occurredTime).toBeNull();
    expect(createMobilityEventSchema.parse({ ...base, occurredTime: '23:59' }).occurredTime).toBe(
      '23:59',
    );
  });

  it('事件必須涵蓋至少一位成員且不可重複', () => {
    const base = { type: 'address_change', occurredOn: '2027-04-01' };
    expect(createMobilityEventSchema.safeParse({ ...base, memberIds: [] }).success).toBe(false);
    expect(createMobilityEventSchema.safeParse({ ...base, memberIds: [ID, ID] }).success).toBe(
      false,
    );
  });

  it('未知國家代碼被拒絕', () => {
    expect(createMobilityCaseSchema.safeParse({ assigneeId: ID, hostCountry: 'SG' }).success).toBe(
      false,
    );
    expect(mobilityCoordinatorParamsSchema.safeParse({ userId: ID, country: 'jp' }).success).toBe(
      false,
    );
  });

  it('派出國未指定時為台灣，且派駐國不可與派出國相同', () => {
    expect(
      createMobilityCaseSchema.parse({ assigneeId: ID, hostCountry: 'JP' }).originCountry,
    ).toBe('TW');
    expect(createMobilityCaseSchema.safeParse({ assigneeId: ID, hostCountry: 'TW' }).success).toBe(
      false,
    );
  });

  it('修改案件不可變更派駐國', () => {
    expect(updateMobilityCaseSchema.safeParse({ hostCountry: 'IN' }).success).toBe(false);
    expect(updateMobilityCaseSchema.safeParse({}).success).toBe(false);
    expect(updateMobilityCaseSchema.safeParse({ status: 'closed' }).success).toBe(true);
  });

  it('總覽的旗標以查詢字串的布林值解析', () => {
    expect(mobilityCaseListQuerySchema.parse({ overdue: 'false', blocked: 'true' })).toEqual({
      overdue: false,
      blocked: true,
    });
  });
});
