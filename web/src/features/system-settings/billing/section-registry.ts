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
import type { BillingSettings } from '../types'
import { createSectionRegistry } from '../utils/section-registry'

const BILLING_SECTIONS = [
  {
    id: 'social-rewards',
    titleKey: 'Social binding rewards',
  },
  {
    id: 'quota',
    titleKey: 'Quota Settings',
  },
  {
    id: 'currency',
    titleKey: 'Currency & Display',
  },
  {
    id: 'model-pricing',
    searchKeys: ['Price'],
    titleKey: 'Model Pricing',
  },
  {
    id: 'group-pricing',
    searchKeys: ['Group', 'Price'],
    titleKey: 'Group Pricing',
  },
  {
    id: 'payment',
    searchKeys: ['Payment methods', 'Recharge', 'Wallet'],
    titleKey: 'Payment Gateway',
  },
] as const

export type BillingSectionId = (typeof BILLING_SECTIONS)[number]['id']

const billingRegistry = createSectionRegistry<
  BillingSectionId,
  BillingSettings
>({
  sections: BILLING_SECTIONS,
  defaultSection: 'quota',
  basePath: '/system-settings/billing',
  urlStyle: 'path',
})

export const BILLING_SECTION_IDS = billingRegistry.sectionIds
export const BILLING_DEFAULT_SECTION = billingRegistry.defaultSection
export const getBillingSectionNavItems = billingRegistry.getSectionNavItems
export const defineBillingSectionContent = billingRegistry.defineContent
export const getBillingSectionMeta = billingRegistry.getSectionMeta
