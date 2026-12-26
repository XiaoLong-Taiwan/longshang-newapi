/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as
published by the Free Software Foundation, either version 3 of the
License, or (at your option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
GNU Affero General Public License for more details.

You should have received a copy of the GNU Affero General Public License
along with this program. If not, see <https://www.gnu.org/licenses/>.

For commercial licensing, please contact support@quantumnous.com
*/
import { Link } from '@tanstack/react-router'
import type { Table } from '@tanstack/react-table'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { CopyButton } from '@/components/copy-button'
import {
  DataTableBulkActions as BulkActionsToolbar,
  StaticDataTable,
} from '@/components/data-table'
import { Dialog } from '@/components/dialog'
import { Button } from '@/components/ui/button'
import { useIsSidebarModuleVisible } from '@/hooks/use-sidebar-config'
import { formatQuotaWithCurrency } from '@/lib/currency'
import { formatNumber } from '@/lib/format'
import { ROLE } from '@/lib/roles'
import { useAuthStore } from '@/stores/auth-store'

import type { User } from '../types'

interface DataTableBulkActionsProps {
  table: Table<User>
}

export function DataTableBulkActions({ table }: DataTableBulkActionsProps) {
  const { t } = useTranslation()
  const [compare, setCompare] = useState(false)
  const logsVisible = useIsSidebarModuleVisible('/usage-logs/common')
  const isAdmin = useAuthStore(
    (state) => (state.auth.user?.role ?? ROLE.GUEST) >= ROLE.ADMIN
  )
  const users = table
    .getFilteredSelectedRowModel()
    .rows.map((row) => row.original)
  if (!users.length || !isAdmin) return null
  return (
    <>
      <BulkActionsToolbar table={table} entityName={t('User')}>
        <CopyButton
          value={users.map((user) => user.id).join('\n')}
          size='sm'
          variant='outline'
          aria-label={t('Copy user IDs')}
        >
          {t('Copy user IDs')}
        </CopyButton>
        {users.length > 1 && (
          <Button size='sm' onClick={() => setCompare(true)}>
            {t('Compare users')}
          </Button>
        )}
        {users.length === 1 && logsVisible && users[0].username && (
          <Button
            size='sm'
            render={
              <Link
                to='/usage-logs/$section'
                params={{ section: 'common' }}
                search={{ username: users[0].username }}
              />
            }
          >
            {t('Usage Logs')}
          </Button>
        )}
      </BulkActionsToolbar>
      <Dialog
        open={compare}
        onOpenChange={setCompare}
        title={t('Compare users')}
      >
        <StaticDataTable
          data={users}
          getRowKey={(row) => row.id}
          columns={[
            { id: 'id', header: t('ID'), cell: (row) => row.id },
            {
              id: 'username',
              header: t('Username'),
              cell: (row) => row.username,
            },
            {
              id: 'quota',
              header: t('Available Balance'),
              cell: (row) => formatQuotaWithCurrency(row.quota),
            },
            {
              id: 'used',
              header: t('Total Used'),
              cell: (row) => formatQuotaWithCurrency(row.used_quota),
            },
            {
              id: 'requests',
              header: t('Request Count'),
              cell: (row) => formatNumber(row.request_count),
            },
          ]}
        />
      </Dialog>
    </>
  )
}
