import type { UserDetail } from '@ams/shared';
import { useQuery } from '@tanstack/react-query';
import { Select, type SelectProps } from 'antd';
import { useMemo } from 'react';
import { usersApi } from '../api/users';

/**
 * 使用者選擇器（管理者用）。一次載入在職使用者供前端搜尋，
 * 規模為數十至數百人時不需伺服端搜尋。
 */
export function UserSelect({
  excludeIds = [],
  onlyActive = true,
  ...props
}: SelectProps<string> & { excludeIds?: string[]; onlyActive?: boolean }) {
  const users = useQuery({
    queryKey: ['users', 'options', onlyActive],
    queryFn: () => usersApi.list({ pageSize: 200, ...(onlyActive ? { status: 'active' } : {}) }),
  });
  const options = useMemo(
    () =>
      (users.data?.items ?? [])
        .filter((u: UserDetail) => !excludeIds.includes(u.id))
        .map((u: UserDetail) => ({ value: u.id, label: `${u.name} (${u.employeeNo})` })),
    [users.data, excludeIds],
  );
  return (
    <Select<string>
      showSearch
      optionFilterProp="label"
      loading={users.isLoading}
      options={options}
      allowClear
      {...props}
    />
  );
}
