import { describe, expect, it } from 'vitest';
import {
  ALL_LEAVE_UNITS,
  CompensationType,
  HolidayType,
  LeaveUnit,
  MissingPunchSide,
  MissingPunchTimeSource,
  Role,
  Weekday,
} from '../enums';
import { Gender } from '../enums';
import {
  approvalFlowRuleSchema,
  assignShiftsSchema,
  setShiftEditorDepartmentsSchema,
  SHIFT_ASSIGNMENT_BATCH_MAX,
  shiftRosterQuerySchema,
  approveSchema,
  booleanQuerySchema,
  detectQuestionLanguage,
  handbookAskSchema,
  HANDBOOK_QUESTION_MAX_LENGTH,
  changePasswordSchema,
  createLeaveRequestForUserSchema,
  createMissingPunchRequestSchema,
  createLeaveRequestSchema,
  previewLeaveDurationSchema,
  systemSettingsSchema,
  createLeaveTypeSchema,
  createOvertimeRequestSchema,
  createPasswordSchema,
  changeUserStatusSchema,
  createUserSchema,
  dailyAttendanceQuerySchema,
  dashboardRangeQuerySchema,
  dateRangeQuerySchema,
  exceedsMaxRange,
  holidaySchema,
  listEmailLogsQuerySchema,
  listUsersQuerySchema,
  loginSchema,
  paginationQuerySchema,
  rejectSchema,
  respondToDeputySchema,
  timeOfDaySchema,
  updateMyProfileSchema,
  updateUserSchema,
  workScheduleSchema,
  workforceQuerySchema,
} from './index';

describe('共用 schema', () => {
  describe('可同時服務後端驗證與前端表單', () => {
    it('同一份 schema 既能解析查詢字串（後端），也能解析表單物件（前端）', () => {
      const fromQueryString = listUsersQuerySchema.parse({ page: '2', pageSize: '50' });
      const fromForm = listUsersQuerySchema.parse({ page: 2, pageSize: 50 });
      expect(fromQueryString).toEqual(fromForm);
      expect(fromQueryString.page).toBe(2);
    });

    it('未提供分頁參數時套用預設值', () => {
      expect(paginationQuerySchema.parse({})).toEqual({ page: 1, pageSize: 20 });
    });

    it('safeParse 產出可映射為欄位層級錯誤的 issue 路徑', () => {
      const result = createUserSchema.safeParse({
        email: 'not-an-email',
        name: '',
        employeeNo: 'E001',
        hireDate: '2024-01-01',
      });
      expect(result.success).toBe(false);
      if (!result.success) {
        const fields = result.error.issues.map((i) => i.path.join('.'));
        expect(fields).toContain('email');
        expect(fields).toContain('name');
      }
    });
  });

  describe('登入與密碼', () => {
    it('登入時信箱會被轉為小寫並去除空白', () => {
      const parsed = loginSchema.parse({ email: '  Admin@Example.COM ', password: 'x' });
      expect(parsed.email).toBe('admin@example.com');
    });

    it('密碼強度：長度不足被拒', () => {
      expect(createPasswordSchema(8).safeParse('Ab1').success).toBe(false);
    });

    it('密碼強度：缺少數字被拒', () => {
      expect(createPasswordSchema(8).safeParse('OnlyLetters').success).toBe(false);
    });

    it('密碼強度：缺少英文字母被拒', () => {
      expect(createPasswordSchema(8).safeParse('12345678').success).toBe(false);
    });

    it('密碼強度：同時含英數且長度足夠時通過', () => {
      expect(createPasswordSchema(8).safeParse('Passw0rd').success).toBe(true);
    });

    it('長度下限可由伺服端設定注入', () => {
      expect(createPasswordSchema(12).safeParse('Passw0rd').success).toBe(false);
      expect(createPasswordSchema(12).safeParse('Passw0rdLong').success).toBe(true);
    });

    it('變更密碼時新舊密碼不可相同', () => {
      const result = changePasswordSchema.safeParse({
        currentPassword: 'Passw0rd',
        newPassword: 'Passw0rd',
      });
      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.issues[0]?.path).toEqual(['newPassword']);
      }
    });
  });

  describe('使用者', () => {
    it('未指定角色時預設為一般使用者', () => {
      const parsed = createUserSchema.parse({
        email: 'a@example.com',
        name: '王小明',
        employeeNo: 'E001',
        hireDate: '2024-03-01',
      });
      expect(parsed.role).toBe(Role.EMPLOYEE);
    });

    it('到職日格式錯誤被拒', () => {
      const result = createUserSchema.safeParse({
        email: 'a@example.com',
        name: '王小明',
        employeeNo: 'E001',
        hireDate: '2024/03/01',
      });
      expect(result.success).toBe(false);
    });

    it('個人資料更新不含角色、部門、主管等欄位', () => {
      const parsed = updateMyProfileSchema.parse({
        name: '新名字',
        role: 'admin',
        departmentId: '00000000-0000-4000-8000-000000000000',
      } as never);
      expect(parsed).toEqual({ name: '新名字' });
      expect('role' in parsed).toBe(false);
    });
  });

  describe('班表與行事曆', () => {
    it('時刻格式限定 HH:mm', () => {
      expect(timeOfDaySchema.safeParse('09:00').success).toBe(true);
      expect(timeOfDaySchema.safeParse('9:00').success).toBe(false);
      expect(timeOfDaySchema.safeParse('24:00').success).toBe(false);
    });

    const schedule = (overrides: Record<string, unknown> = {}) => ({
      name: '標準班',
      startTime: '09:00',
      endTime: '18:00',
      breakStartTime: '12:00',
      breakEndTime: '13:00',
      lateGraceMinutes: 10,
      earlyLeaveGraceMinutes: 0,
      workdays: [Weekday.MONDAY],
      ...overrides,
    });

    it('班表工作日不可重複', () => {
      const result = workScheduleSchema.safeParse(
        schedule({ workdays: [Weekday.MONDAY, Weekday.MONDAY] }),
      );
      expect(result.success).toBe(false);
    });

    it('跨日班（下班早於上班）可被接受', () => {
      const result = workScheduleSchema.safeParse(
        schedule({
          name: '大夜班',
          startTime: '22:00',
          endTime: '06:00',
          breakStartTime: '02:00',
          breakEndTime: '03:00',
          workdays: [Weekday.MONDAY, Weekday.TUESDAY],
        }),
      );
      expect(result.success).toBe(true);
    });

    it('休息時段落在班次內時接受', () => {
      expect(
        workScheduleSchema.safeParse(
          schedule({
            startTime: '08:00',
            endTime: '16:40',
            breakStartTime: '12:00',
            breakEndTime: '12:40',
          }),
        ).success,
      ).toBe(true);
    });

    it('休息時段落在班次之外時拒絕', () => {
      const result = workScheduleSchema.safeParse(
        schedule({ breakStartTime: '19:00', breakEndTime: '19:30' }),
      );
      expect(result.success).toBe(false);
      expect(result.error?.issues.some((i) => i.path.includes('breakStartTime'))).toBe(true);
    });

    it('休息開始早於上班時間時拒絕', () => {
      expect(
        workScheduleSchema.safeParse(schedule({ breakStartTime: '08:00', breakEndTime: '08:30' }))
          .success,
      ).toBe(false);
    });

    it('休息結束早於開始時拒絕', () => {
      const result = workScheduleSchema.safeParse(
        schedule({ breakStartTime: '13:00', breakEndTime: '12:00' }),
      );
      expect(result.success).toBe(false);
      expect(result.error?.issues.some((i) => i.path.includes('breakEndTime'))).toBe(true);
    });

    it('休息開始與結束相同表示沒有休息時段', () => {
      expect(
        workScheduleSchema.safeParse(schedule({ breakStartTime: '00:00', breakEndTime: '00:00' }))
          .success,
      ).toBe(true);
    });

    it('班表時刻不限整點或半點', () => {
      expect(
        workScheduleSchema.safeParse(
          schedule({
            startTime: '08:20',
            endTime: '17:05',
            breakStartTime: '12:10',
            breakEndTime: '12:50',
          }),
        ).success,
      ).toBe(true);
    });

    it('行事曆類型限定假日與補班日', () => {
      expect(
        holidaySchema.safeParse({ date: '2026-01-01', name: '元旦', type: HolidayType.HOLIDAY })
          .success,
      ).toBe(true);
      expect(
        holidaySchema.safeParse({ date: '2026-01-01', name: '元旦', type: 'other' }).success,
      ).toBe(false);
    });

    it('日期區間的結束日不得早於起始日', () => {
      expect(dateRangeQuerySchema.safeParse({ from: '2026-03-01', to: '2026-02-01' }).success).toBe(
        false,
      );
      expect(dateRangeQuerySchema.safeParse({ from: '2026-02-01', to: '2026-03-01' }).success).toBe(
        true,
      );
    });
  });

  describe('請假與加班', () => {
    const base = {
      leaveTypeId: '11111111-1111-4111-8111-111111111111',
      reason: '家中有事',
    };

    it('日期格式須為 YYYY-MM-DD', () => {
      const result = createLeaveRequestSchema.safeParse({
        ...base,
        unit: LeaveUnit.FULL_DAY,
        startDate: '2026/03/01',
      });
      expect(result.success).toBe(false);
    });

    it('合法的假單通過驗證', () => {
      const result = createLeaveRequestSchema.safeParse({
        ...base,
        unit: LeaveUnit.FULL_DAY,
        startDate: '2026-03-01',
      });
      expect(result.success).toBe(true);
    });

    it('假別代碼須為小寫英數底線', () => {
      expect(createLeaveTypeSchema.safeParse({ code: 'special_leave' }).success).toBe(true);
      expect(createLeaveTypeSchema.safeParse({ code: 'Special-Leave' }).success).toBe(false);
    });

    it('加班單必須指定補償方式', () => {
      const withoutType = createOvertimeRequestSchema.safeParse({
        startAt: '2026-03-01T18:30:00+08:00',
        endAt: '2026-03-01T21:30:00+08:00',
        reason: '趕專案',
      });
      expect(withoutType.success).toBe(false);

      const withType = createOvertimeRequestSchema.safeParse({
        startAt: '2026-03-01T18:30:00+08:00',
        endAt: '2026-03-01T21:30:00+08:00',
        reason: '趕專案',
        compensationType: CompensationType.COMP_OFF,
      });
      expect(withType.success).toBe(true);
    });
  });

  describe('簽核', () => {
    it('駁回必須填寫意見', () => {
      expect(rejectSchema.safeParse({ comment: '' }).success).toBe(false);
      expect(rejectSchema.safeParse({}).success).toBe(false);
      expect(rejectSchema.safeParse({ comment: '不同意' }).success).toBe(true);
    });

    it('核准的意見為選填', () => {
      expect(approveSchema.safeParse({}).success).toBe(true);
    });

    it('簽核規則的區間上限不得小於下限', () => {
      const result = approvalFlowRuleSchema.safeParse({
        name: '長假加簽',
        requestType: 'leave',
        minMinutes: 2400,
        maxMinutes: 480,
        requiredSteps: 2,
      });
      expect(result.success).toBe(false);
    });

    it('加班規則不可指定假別', () => {
      const result = approvalFlowRuleSchema.safeParse({
        name: '加班規則',
        requestType: 'overtime',
        leaveTypeId: '11111111-1111-4111-8111-111111111111',
        requiredSteps: 1,
      });
      expect(result.success).toBe(false);
    });
  });

  describe('請假單位與期間', () => {
    const base = {
      leaveTypeId: '11111111-1111-4111-8111-111111111111',
      reason: '事由',
    };
    const parse = (overrides: Record<string, unknown>) =>
      createLeaveRequestSchema.safeParse({ ...base, ...overrides });

    it('整天可指定單一日期或跨多日', () => {
      expect(parse({ unit: LeaveUnit.FULL_DAY, startDate: '2026-10-01' }).success).toBe(true);
      expect(
        parse({ unit: LeaveUnit.FULL_DAY, startDate: '2026-10-01', endDate: '2026-10-05' }).success,
      ).toBe(true);
    });

    it('整天的結束日期不得早於起始日期', () => {
      expect(
        parse({ unit: LeaveUnit.FULL_DAY, startDate: '2026-10-05', endDate: '2026-10-01' }).success,
      ).toBe(false);
    });

    it('非小時假不接受時刻', () => {
      const result = parse({
        unit: LeaveUnit.FULL_DAY,
        startDate: '2026-10-01',
        startTime: '09:00',
        endTime: '18:00',
      });
      expect(result.success).toBe(false);
      expect(result.error?.issues.some((i) => i.path.includes('startTime'))).toBe(true);
    });

    it('半天僅適用單一日期', () => {
      expect(parse({ unit: LeaveUnit.HALF_DAY_AM, startDate: '2026-10-01' }).success).toBe(true);
      const result = parse({
        unit: LeaveUnit.HALF_DAY_AM,
        startDate: '2026-10-01',
        endDate: '2026-10-02',
      });
      expect(result.success).toBe(false);
      expect(result.error?.issues.some((i) => i.path.includes('endDate'))).toBe(true);
    });

    it('小時假必須提供起訖時刻', () => {
      expect(
        parse({
          unit: LeaveUnit.HOURLY,
          startDate: '2026-10-01',
          startTime: '09:00',
          endTime: '11:30',
        }).success,
      ).toBe(true);
      expect(parse({ unit: LeaveUnit.HOURLY, startDate: '2026-10-01' }).success).toBe(false);
    });

    it('小時假的結束時刻必須晚於起始時刻', () => {
      const result = parse({
        unit: LeaveUnit.HOURLY,
        startDate: '2026-10-01',
        startTime: '11:00',
        endTime: '09:00',
      });
      expect(result.success).toBe(false);
      expect(result.error?.issues.some((i) => i.path.includes('endTime'))).toBe(true);
    });

    it('試算與代建沿用同一組期間規則', () => {
      expect(
        previewLeaveDurationSchema.safeParse({
          leaveTypeId: base.leaveTypeId,
          unit: LeaveUnit.HALF_DAY_PM,
          startDate: '2026-10-01',
        }).success,
      ).toBe(true);
      expect(
        createLeaveRequestForUserSchema.safeParse({
          ...base,
          userId: '22222222-2222-4222-8222-222222222222',
          unit: LeaveUnit.HALF_DAY_PM,
          startDate: '2026-10-01',
          endDate: '2026-10-02',
          adminReason: '代為建立',
        }).success,
      ).toBe(false);
    });
  });

  describe('假別設定', () => {
    const leaveType = (overrides: Record<string, unknown> = {}) => ({
      code: 'custom_leave',
      minimumUnitMinutes: 30,
      minimumLeaveMinutes: 60,
      allowedUnits: [LeaveUnit.FULL_DAY, LeaveUnit.HOURLY],
      ...overrides,
    });

    it('接受合法的最少時數與最小單位組合', () => {
      expect(createLeaveTypeSchema.safeParse(leaveType()).success).toBe(true);
    });

    it('最少時數不是最小單位的倍數時拒絕', () => {
      const result = createLeaveTypeSchema.safeParse(leaveType({ minimumLeaveMinutes: 45 }));
      expect(result.success).toBe(false);
      expect(result.error?.issues.some((i) => i.path.includes('minimumLeaveMinutes'))).toBe(true);
    });

    it('最小時數單位必須是允許的值', () => {
      expect(createLeaveTypeSchema.safeParse(leaveType({ minimumUnitMinutes: 7 })).success).toBe(
        false,
      );
      expect(
        createLeaveTypeSchema.safeParse(
          leaveType({ minimumUnitMinutes: 15, minimumLeaveMinutes: 60 }),
        ).success,
      ).toBe(true);
    });

    it('允許的請假單位不可為空', () => {
      expect(createLeaveTypeSchema.safeParse(leaveType({ allowedUnits: [] })).success).toBe(false);
    });

    it('允許的請假單位不可重複', () => {
      expect(
        createLeaveTypeSchema.safeParse(
          leaveType({ allowedUnits: [LeaveUnit.HOURLY, LeaveUnit.HOURLY] }),
        ).success,
      ).toBe(false);
    });

    it('未指定時預設開放全部請假單位', () => {
      const result = createLeaveTypeSchema.safeParse({ code: 'custom_leave' });
      expect(result.success).toBe(true);
      expect(result.data?.allowedUnits).toEqual([...ALL_LEAVE_UNITS]);
    });
  });

  describe('補卡規則設定', () => {
    const base = {
      annualLeaveExpiryMode: 'defer',
      compOffValidMonths: 6,
      overtimeDailyLimitMinutes: 240,
      overtimeMonthlyLimitMinutes: 2700,
      overtimeMaxFutureDays: 30,
      deputyRequired: true,
      deputyRequiredThresholdMinutes: 480,
      missingPunchDeadlineDays: 7,
      missingPunchMonthlyLimit: 3,
      missingPunchTimeSource: MissingPunchTimeSource.MANUAL,
    };

    it('合法設定通過驗證', () => {
      expect(systemSettingsSchema.safeParse(base).success).toBe(true);
    });

    it('0 表示不限期限與不限次數', () => {
      expect(
        systemSettingsSchema.safeParse({
          ...base,
          missingPunchDeadlineDays: 0,
          missingPunchMonthlyLimit: 0,
        }).success,
      ).toBe(true);
    });

    it('負值與超出上限被拒', () => {
      expect(
        systemSettingsSchema.safeParse({ ...base, missingPunchDeadlineDays: -1 }).success,
      ).toBe(false);
      expect(
        systemSettingsSchema.safeParse({ ...base, missingPunchMonthlyLimit: 32 }).success,
      ).toBe(false);
    });

    it('時刻來源限定為兩種模式', () => {
      expect(
        systemSettingsSchema.safeParse({ ...base, missingPunchTimeSource: 'auto' }).success,
      ).toBe(false);
      expect(
        systemSettingsSchema.safeParse({
          ...base,
          missingPunchTimeSource: MissingPunchTimeSource.SCHEDULE,
        }).success,
      ).toBe(true);
    });
  });

  describe('補卡申請', () => {
    const base = { workDate: '2026-09-21', side: MissingPunchSide.CLOCK_OUT, reason: '忘記打卡' };

    it('不帶時刻時通過驗證（時刻是否必填由伺服端依系統設定判斷）', () => {
      expect(createMissingPunchRequestSchema.safeParse(base).success).toBe(true);
    });

    it('帶時刻時通過驗證', () => {
      expect(
        createMissingPunchRequestSchema.safeParse({ ...base, punchTime: '18:00' }).success,
      ).toBe(true);
    });

    it('時刻格式須為 HH:mm', () => {
      expect(
        createMissingPunchRequestSchema.safeParse({ ...base, punchTime: '18:00:00' }).success,
      ).toBe(false);
      expect(
        createMissingPunchRequestSchema.safeParse({ ...base, punchTime: '25:00' }).success,
      ).toBe(false);
    });

    it('側別限定為上班或下班', () => {
      expect(createMissingPunchRequestSchema.safeParse({ ...base, side: 'lunch' }).success).toBe(
        false,
      );
    });

    it('日期格式須為 YYYY-MM-DD', () => {
      expect(
        createMissingPunchRequestSchema.safeParse({ ...base, workDate: '2026/09/21' }).success,
      ).toBe(false);
    });

    it('原因必填', () => {
      expect(createMissingPunchRequestSchema.safeParse({ ...base, reason: '   ' }).success).toBe(
        false,
      );
    });
  });

  describe('代理人', () => {
    it('拒絕代理時必須填寫原因', () => {
      expect(respondToDeputySchema.safeParse({ accept: false }).success).toBe(false);
      expect(respondToDeputySchema.safeParse({ accept: false, reason: '當天也請假' }).success).toBe(
        true,
      );
    });

    it('接受代理不需填寫原因', () => {
      expect(respondToDeputySchema.safeParse({ accept: true }).success).toBe(true);
    });
  });
});

describe('性別與離職日', () => {
  const baseUser = {
    email: 'someone@example.com',
    name: '某人',
    employeeNo: 'E9001',
    hireDate: '2026-01-05',
  };

  it('未提供性別時預設為未揭露', () => {
    const parsed = createUserSchema.parse(baseUser);
    expect(parsed.gender).toBe(Gender.UNDISCLOSED);
  });

  it('接受四個允許的性別值', () => {
    for (const gender of [Gender.MALE, Gender.FEMALE, Gender.OTHER, Gender.UNDISCLOSED]) {
      expect(createUserSchema.safeParse({ ...baseUser, gender }).success).toBe(true);
    }
  });

  it('拒絕允許值以外的性別', () => {
    expect(createUserSchema.safeParse({ ...baseUser, gender: 'unknown' }).success).toBe(false);
  });

  it('修改使用者時性別為選填', () => {
    expect(updateUserSchema.safeParse({}).success).toBe(true);
    expect(updateUserSchema.safeParse({ gender: Gender.FEMALE }).success).toBe(true);
    expect(updateUserSchema.safeParse({ gender: 'n/a' }).success).toBe(false);
  });

  it('離職日須為 YYYY-MM-DD', () => {
    expect(
      changeUserStatusSchema.safeParse({ status: 'resigned', terminationDate: '2026-03-31' })
        .success,
    ).toBe(true);
    expect(
      changeUserStatusSchema.safeParse({ status: 'resigned', terminationDate: '2026/03/31' })
        .success,
    ).toBe(false);
  });

  it('離職日為選填，必填與否由伺服端依狀態判定', () => {
    expect(changeUserStatusSchema.safeParse({ status: 'suspended' }).success).toBe(true);
  });
});

describe('班表代碼', () => {
  const baseSchedule = {
    name: 'A 班',
    startTime: '06:00',
    endTime: '14:00',
    breakStartTime: '00:00',
    breakEndTime: '00:00',
    lateGraceMinutes: 10,
    earlyLeaveGraceMinutes: 0,
    workdays: [Weekday.MONDAY, Weekday.TUESDAY],
  };

  it('代碼為選填', () => {
    expect(workScheduleSchema.safeParse(baseSchedule).success).toBe(true);
  });

  it('代碼不得超過 10 字元', () => {
    expect(workScheduleSchema.safeParse({ ...baseSchedule, code: 'A' }).success).toBe(true);
    expect(workScheduleSchema.safeParse({ ...baseSchedule, code: 'A'.repeat(10) }).success).toBe(
      true,
    );
    expect(workScheduleSchema.safeParse({ ...baseSchedule, code: 'A'.repeat(11) }).success).toBe(
      false,
    );
  });

  it('空字串視同未指定', () => {
    const parsed = workScheduleSchema.parse({ ...baseSchedule, code: '   ' });
    expect(parsed.code).toBeNull();
  });
});

describe('儀表板查詢', () => {
  it('期間為選填，省略時由伺服端補上當月', () => {
    expect(dashboardRangeQuerySchema.safeParse({}).success).toBe(true);
  });

  it('結束日早於起始日會被拒絕', () => {
    expect(
      dashboardRangeQuerySchema.safeParse({ from: '2026-03-01', to: '2026-02-01' }).success,
    ).toBe(false);
    expect(
      dashboardRangeQuerySchema.safeParse({ from: '2026-02-01', to: '2026-03-01' }).success,
    ).toBe(true);
  });

  it('期間長度上限為 366 天，含頭含尾', () => {
    expect(exceedsMaxRange('2026-01-01', '2026-12-31')).toBe(false);
    expect(exceedsMaxRange('2026-01-01', '2027-01-01')).toBe(false);
    expect(exceedsMaxRange('2026-01-01', '2027-01-02')).toBe(true);
  });

  it('每日明細預設以部門分組', () => {
    expect(dailyAttendanceQuerySchema.parse({}).dimension).toBe('department');
    expect(dailyAttendanceQuerySchema.parse({ dimension: 'shift' }).dimension).toBe('shift');
    expect(dailyAttendanceQuerySchema.safeParse({ dimension: 'team' }).success).toBe(false);
  });

  it('人數趨勢預設以月彙總', () => {
    expect(workforceQuerySchema.parse({}).interval).toBe('month');
    expect(workforceQuerySchema.parse({ interval: 'year' }).interval).toBe('year');
    expect(workforceQuerySchema.safeParse({ interval: 'week' }).success).toBe(false);
  });
});

describe('寄送紀錄查詢', () => {
  it('模板參數只接受列舉成員', () => {
    expect(listEmailLogsQuerySchema.parse({ template: 'approval_pending' }).template).toBe(
      'approval_pending',
    );
    // 放行任意字串會讓打錯的模板名靜默回傳空清單，而不是明確被拒
    expect(listEmailLogsQuerySchema.safeParse({ template: 'approval_pendign' }).success).toBe(
      false,
    );
    expect(listEmailLogsQuerySchema.safeParse({ template: '' }).success).toBe(false);
  });

  it('模板、收件者與狀態皆為選填且可並存', () => {
    const q = listEmailLogsQuerySchema.parse({
      template: 'account_credentials',
      status: 'failed',
      recipient: 'a@example.com',
    });
    expect(q.template).toBe('account_credentials');
    expect(q.status).toBe('failed');
    expect(q.recipient).toBe('a@example.com');
    expect(listEmailLogsQuerySchema.parse({}).template).toBeUndefined();
  });
});

describe('booleanQuerySchema', () => {
  it('把查詢字串的 "false" 讀成 false', () => {
    // z.coerce.boolean() 會讀成 true（Boolean('false') === true），這正是它存在的理由
    expect(booleanQuerySchema.parse('false')).toBe(false);
    expect(booleanQuerySchema.parse('0')).toBe(false);
    expect(booleanQuerySchema.parse('no')).toBe(false);
  });

  it('把表示肯定的字串讀成 true', () => {
    expect(booleanQuerySchema.parse('true')).toBe(true);
    expect(booleanQuerySchema.parse('1')).toBe(true);
    expect(booleanQuerySchema.parse('yes')).toBe(true);
  });

  it('已經是布林值時原樣通過', () => {
    expect(booleanQuerySchema.parse(true)).toBe(true);
    expect(booleanQuerySchema.parse(false)).toBe(false);
  });

  it('拒絕無法判定的字串，而不是悄悄當成 true', () => {
    expect(() => booleanQuerySchema.parse('maybe')).toThrow();
  });
});

describe('detectQuestionLanguage', () => {
  it('含中文字即視為中文問句', () => {
    expect(detectQuestionLanguage('病假要什麼證明？')).toBe('zh-TW');
    expect(detectQuestionLanguage('ESIC 的給付範圍？')).toBe('zh-TW');
  });

  it('純英文問句視為英文', () => {
    expect(detectQuestionLanguage('What proof is needed for sick leave?')).toBe('en');
    expect(detectQuestionLanguage('Is the LWF deducted in December?')).toBe('en');
  });

  it('依問句而非介面語系判定', () => {
    // 同一位使用者可能以英文問法規用語、以中文問日常規定
    expect(detectQuestionLanguage('How is gratuity calculated?')).toBe('en');
    expect(detectQuestionLanguage('離職慰勞金怎麼算？')).toBe('zh-TW');
  });

  it('數字與標點不影響判定', () => {
    expect(detectQuestionLanguage('2,50,001 to 5,00,000?')).toBe('en');
  });

  it('含假名的問句視為日文，即使同時含有漢字', () => {
    // 日文與中文共用漢字，只看漢字會把這句判成中文
    expect(detectQuestionLanguage('病気休暇にはどんな証明書が必要ですか？')).toBe('ja');
    expect(detectQuestionLanguage('ESIC の給付範囲は？')).toBe('ja');
  });

  it('只有片假名的日文問句視為日文', () => {
    expect(detectQuestionLanguage('ボーナスのスケジュール')).toBe('ja');
    // 半形片假名
    expect(detectQuestionLanguage('ﾎﾞｰﾅｽ')).toBe('ja');
  });

  it('全漢字的日文問句會被判為中文（已知限制）', () => {
    // 沒有假名就無從區分中日文；記錄此限制，日後若改變判定方式這條會提醒
    expect(detectQuestionLanguage('有給休暇日数')).toBe('zh-TW');
  });
});

describe('handbookAskSchema', () => {
  it('超長問句被擋下', () => {
    const tooLong = '假'.repeat(HANDBOOK_QUESTION_MAX_LENGTH + 1);
    expect(handbookAskSchema.safeParse({ question: tooLong }).success).toBe(false);
    // 上限本身仍然可用，避免把邊界寫成「必須少於上限」
    expect(
      handbookAskSchema.safeParse({ question: '假'.repeat(HANDBOOK_QUESTION_MAX_LENGTH) }).success,
    ).toBe(true);
  });

  it('空白問句被擋下', () => {
    expect(handbookAskSchema.safeParse({ question: '   ' }).success).toBe(false);
  });
});

describe('assignShiftsSchema', () => {
  const USER = '6f1c2b8e-4f3a-4b8e-9c1d-2a3b4c5d6e7f';
  const SCHEDULE = '0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d';

  it('workScheduleId 為 null 表示清除調班', () => {
    const r = assignShiftsSchema.safeParse({
      items: [{ userId: USER, date: '2026-12-01', workScheduleId: null }],
    });
    expect(r.success).toBe(true);
    expect(r.success && r.data.items[0]!.workScheduleId).toBeNull();
  });

  it('日期格式不符被拒絕', () => {
    expect(
      assignShiftsSchema.safeParse({
        items: [{ userId: USER, date: '2026/12/01', workScheduleId: SCHEDULE }],
      }).success,
    ).toBe(false);
  });

  it('同一人同一日重複被拒絕', () => {
    const item = { userId: USER, date: '2026-12-01', workScheduleId: SCHEDULE };
    expect(assignShiftsSchema.safeParse({ items: [item, item] }).success).toBe(false);
  });

  it('空批次與超過上限皆被拒絕，上限本身可用', () => {
    expect(assignShiftsSchema.safeParse({ items: [] }).success).toBe(false);
    const make = (n: number) =>
      Array.from({ length: n }, (_, i) => ({
        userId: USER,
        date: new Date(Date.UTC(2027, 0, 1) + i * 86_400_000).toISOString().slice(0, 10),
        workScheduleId: SCHEDULE,
      }));
    expect(assignShiftsSchema.safeParse({ items: make(SHIFT_ASSIGNMENT_BATCH_MAX) }).success).toBe(
      true,
    );
    expect(
      assignShiftsSchema.safeParse({ items: make(SHIFT_ASSIGNMENT_BATCH_MAX + 1) }).success,
    ).toBe(false);
  });

  it('空白原因視為未填', () => {
    const r = assignShiftsSchema.safeParse({
      items: [{ userId: USER, date: '2026-12-01', workScheduleId: SCHEDULE }],
      reason: '   ',
    });
    expect(r.success && r.data.reason).toBeUndefined();
  });
});

describe('shiftRosterQuerySchema', () => {
  it('結束日早於起始日被拒絕', () => {
    expect(
      shiftRosterQuerySchema.safeParse({
        departmentId: '6f1c2b8e-4f3a-4b8e-9c1d-2a3b4c5d6e7f',
        from: '2026-12-31',
        to: '2026-12-01',
      }).success,
    ).toBe(false);
  });
});

describe('setShiftEditorDepartmentsSchema', () => {
  it('空陣列表示移除權限，重複部門被拒絕', () => {
    const id = '6f1c2b8e-4f3a-4b8e-9c1d-2a3b4c5d6e7f';
    expect(setShiftEditorDepartmentsSchema.safeParse({ departmentIds: [] }).success).toBe(true);
    expect(setShiftEditorDepartmentsSchema.safeParse({ departmentIds: [id, id] }).success).toBe(
      false,
    );
  });
});
