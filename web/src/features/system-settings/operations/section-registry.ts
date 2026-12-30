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
import type { OperationsSettings } from '../types'
import { createSectionRegistry } from '../utils/section-registry'

const OPERATIONS_SECTIONS = [
  {
    id: 'behavior',
    titleKey: 'System Behavior',
  },
  {
    id: 'alerts',
    titleKey: 'Model performance metrics',
  },
  {
    id: 'email',
    searchKeys: ['SMTP Host'],
    titleKey: 'Email & Notifications',
  },
  {
    id: 'site-notifications',
    titleKey: 'Site Notifications',
  },
  {
    id: 'worker',
    titleKey: 'Worker Proxy',
  },
  {
    id: 'logs',
    searchKeys: ['Logs'],
    titleKey: 'Log Maintenance',
  },
  {
    id: 'performance',
    titleKey: 'Performance',
  },
  {
    id: 'update-checker',
    searchKeys: ['Version'],
    titleKey: 'System maintenance',
  },
] as const

export type OperationsSectionId = (typeof OPERATIONS_SECTIONS)[number]['id']

const operationsRegistry = createSectionRegistry<
  OperationsSectionId,
  OperationsSettings,
  [string | null | undefined, number | null | undefined]
>({
  sections: OPERATIONS_SECTIONS,
  defaultSection: 'behavior',
  basePath: '/system-settings/operations',
  urlStyle: 'path',
})

export const OPERATIONS_SECTION_IDS = operationsRegistry.sectionIds
export const OPERATIONS_DEFAULT_SECTION = operationsRegistry.defaultSection
export const getOperationsSectionNavItems =
  operationsRegistry.getSectionNavItems
export const defineOperationsSectionContent = operationsRegistry.defineContent
export const getOperationsSectionMeta = operationsRegistry.getSectionMeta
