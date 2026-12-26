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
import { z } from 'zod'

import { isHttpUrl } from '@/lib/content-format'

import { safeJsonParse } from '../utils/json-parser'
import {
  formatJsonForEditor,
  getJsonError,
  normalizeJsonForComparison,
  removeTrailingSlash,
} from './utils'

const address = z
  .string()
  .trim()
  .refine(isHttpUrl, 'Provide a valid URL starting with http:// or https://')
export const purchaseSchema = z.object({
  platforms: z
    .array(
      z.object({
        id: z.string().min(1),
        name: z.string().min(1).max(100),
        url: address,
        logo: z.union([z.literal(''), address]),
        fee: z.string().max(200),
        enabled: z.boolean(),
      })
    )
    .max(50),
})

export type PurchaseFormValues = z.infer<typeof purchaseSchema>

export function parsePurchasePlatforms(
  value: string
): PurchaseFormValues['platforms'] {
  const platforms = safeJsonParse<PurchaseFormValues['platforms']>(
    value || '[]',
    { fallback: [], silent: true }
  )
  return Array.isArray(platforms) ? platforms : []
}

function isObject(value: unknown) {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

function jsonField(validate?: (value: unknown) => boolean) {
  return z.string().superRefine((value, context) => {
    const error = getJsonError(value, validate)
    if (error) context.addIssue({ code: 'custom', message: error })
  })
}

function isHttpOriginUrl(value: string) {
  const trimmed = value.trim()
  if (!trimmed) return true

  try {
    const url = new URL(trimmed)
    const isHttpProtocol = url.protocol === 'http:' || url.protocol === 'https:'
    const hasNoPath = url.pathname === '' || url.pathname === '/'
    return isHttpProtocol && hasNoPath && !url.search && !url.hash
  } catch {
    return false
  }
}

export const paymentSchema = purchaseSchema.extend({
  EpayGateways: jsonField(Array.isArray),
  PayPal: jsonField(isObject),
  PayAddress: z.string().refine((value) => {
    const trimmed = value.trim()
    if (!trimmed) return true
    return /^https?:\/\//i.test(trimmed) && isHttpUrl(trimmed)
  }, 'Provide a valid callback URL starting with http:// or https://'),
  EpayId: z.string(),
  EpayKey: z.string(),
  EpaySignType: z.string(),
  EpayMerchantPrivateKey: z.string(),
  EpayPlatformPublicKey: z.string(),
  Price: z.coerce.number().min(0),
  MinTopUp: z.coerce.number().min(0),
  CustomCallbackAddress: z
    .string()
    .refine(
      isHttpOriginUrl,
      'Enter only a top-level callback domain, for example https://api.example.com, without any path.'
    ),
  PayMethods: jsonField(),
  AmountOptions: jsonField(Array.isArray),
  AmountDiscount: jsonField(isObject),
  StripeApiSecret: z.string(),
  StripeWebhookSecret: z.string(),
  StripePriceId: z.string(),
  StripeUnitPrice: z.coerce.number().min(0),
  StripeMinTopUp: z.coerce.number().min(0),
  StripePromotionCodesEnabled: z.boolean(),
  CreemApiKey: z.string(),
  CreemWebhookSecret: z.string(),
  CreemTestMode: z.boolean(),
  CreemProducts: jsonField(Array.isArray),
  WaffoPayMethods: z.string(),
  waffoBinding: z.object({ storeID: z.string(), productID: z.string() }),
  WaffoEnabled: z.boolean(),
  WaffoApiKey: z.string(),
  WaffoPrivateKey: z.string(),
  WaffoPublicCert: z.string(),
  WaffoSandboxPublicCert: z.string(),
  WaffoSandboxApiKey: z.string(),
  WaffoSandboxPrivateKey: z.string(),
  WaffoSandbox: z.boolean(),
  WaffoMerchantId: z.string(),
  WaffoCurrency: z.string(),
  WaffoUnitPrice: z.coerce.number().min(0),
  WaffoMinTopUp: z.coerce.number().min(1),
  WaffoNotifyUrl: z.string(),
  WaffoReturnUrl: z.string(),
  WaffoPancakeMerchantID: z.string(),
  WaffoPancakePrivateKey: z.string(),
  WaffoPancakeReturnURL: z.string(),
})

export type PaymentFormValues = z.infer<typeof paymentSchema>

export function paymentEditorValues(values: PaymentFormValues) {
  return {
    ...values,
    PayMethods: formatJsonForEditor(values.PayMethods),
    AmountOptions: formatJsonForEditor(values.AmountOptions),
    AmountDiscount: formatJsonForEditor(values.AmountDiscount),
    CreemProducts: formatJsonForEditor(values.CreemProducts),
  }
}

export function normalizePaymentValues(values: PaymentFormValues) {
  return {
    PayAddress: removeTrailingSlash(values.PayAddress),
    EpayId: values.EpayId.trim(),
    EpayKey: values.EpayKey.trim(),
    EpaySignType: values.EpaySignType,
    EpayMerchantPrivateKey: values.EpayMerchantPrivateKey.trim(),
    EpayPlatformPublicKey: values.EpayPlatformPublicKey.trim(),
    Price: values.Price,
    MinTopUp: values.MinTopUp,
    CustomCallbackAddress: removeTrailingSlash(values.CustomCallbackAddress),
    PayMethods: values.PayMethods.trim(),
    AmountOptions: values.AmountOptions.trim(),
    AmountDiscount: values.AmountDiscount.trim(),
    EpayGateways: values.EpayGateways.trim(),
    PayPal: values.PayPal.trim(),
    StripeApiSecret: values.StripeApiSecret.trim(),
    StripeWebhookSecret: values.StripeWebhookSecret.trim(),
    StripePriceId: values.StripePriceId.trim(),
    StripeUnitPrice: values.StripeUnitPrice,
    StripeMinTopUp: values.StripeMinTopUp,
    StripePromotionCodesEnabled: values.StripePromotionCodesEnabled,
    CreemApiKey: values.CreemApiKey.trim(),
    CreemWebhookSecret: values.CreemWebhookSecret.trim(),
    CreemTestMode: values.CreemTestMode,
    CreemProducts: values.CreemProducts.trim(),
    WaffoEnabled: values.WaffoEnabled,
    WaffoSandbox: values.WaffoSandbox,
    WaffoMerchantId: values.WaffoMerchantId.trim(),
    WaffoCurrency: values.WaffoCurrency.trim() || 'USD',
    WaffoUnitPrice: values.WaffoUnitPrice,
    WaffoMinTopUp: values.WaffoMinTopUp,
    WaffoNotifyUrl: values.WaffoNotifyUrl.trim(),
    WaffoReturnUrl: values.WaffoReturnUrl.trim(),
    WaffoPublicCert: values.WaffoPublicCert.trim(),
    WaffoSandboxPublicCert: values.WaffoSandboxPublicCert.trim(),
    WaffoApiKey: values.WaffoApiKey.trim(),
    WaffoPrivateKey: values.WaffoPrivateKey.trim(),
    WaffoSandboxApiKey: values.WaffoSandboxApiKey.trim(),
    WaffoSandboxPrivateKey: values.WaffoSandboxPrivateKey.trim(),
    WaffoPayMethods: values.WaffoPayMethods,
    platforms: JSON.stringify(values.platforms),
    WaffoPancakeMerchantID: values.WaffoPancakeMerchantID.trim(),
    WaffoPancakePrivateKey: values.WaffoPancakePrivateKey.trim(),
    WaffoPancakeReturnURL: removeTrailingSlash(
      values.WaffoPancakeReturnURL.trim()
    ),
  }
}

type NormalizedPayment = ReturnType<typeof normalizePaymentValues>
type OptionUpdate = { key: string; value: string | number | boolean }

export function paymentOptionUpdates(
  current: NormalizedPayment,
  initial: NormalizedPayment
): OptionUpdate[] {
  const updates: OptionUpdate[] = []

  function changed(field: keyof NormalizedPayment, key: string = field) {
    const value = current[field]
    if (value !== initial[field]) updates.push({ key, value })
  }
  function changedJson(field: keyof NormalizedPayment, key: string = field) {
    const value = current[field]
    if (
      normalizeJsonForComparison(String(value)) !==
      normalizeJsonForComparison(String(initial[field]))
    ) {
      updates.push({ key, value })
    }
  }

  changed('PayAddress')
  changed('EpayId')
  if (current.EpayKey) changed('EpayKey')
  // The gateway validates saved keys before accepting the RSA signature type.
  if (current.EpayMerchantPrivateKey) {
    changed(
      'EpayMerchantPrivateKey',
      'payment_setting.epay_merchant_private_key'
    )
  }
  changed('EpayPlatformPublicKey', 'payment_setting.epay_platform_public_key')
  changed('EpaySignType', 'payment_setting.epay_sign_type')
  changed('Price')
  changed('MinTopUp')
  changed('CustomCallbackAddress')
  changedJson('PayMethods')
  changedJson('AmountOptions', 'payment_setting.amount_options')
  changedJson('AmountDiscount', 'payment_setting.amount_discount')

  if (current.StripeApiSecret) changed('StripeApiSecret')
  if (current.StripeWebhookSecret) changed('StripeWebhookSecret')
  changed('StripePriceId')
  changed('StripeUnitPrice')
  changed('StripeMinTopUp')
  changed('StripePromotionCodesEnabled')

  if (current.CreemApiKey) changed('CreemApiKey')
  if (current.CreemWebhookSecret) changed('CreemWebhookSecret')
  changed('CreemTestMode')
  changedJson('CreemProducts')

  changed('WaffoEnabled')
  changed('WaffoSandbox')
  changed('WaffoMerchantId')
  changed('WaffoCurrency')
  changed('WaffoUnitPrice')
  changed('WaffoMinTopUp')
  changed('WaffoNotifyUrl')
  changed('WaffoReturnUrl')
  changed('WaffoPublicCert')
  changed('WaffoSandboxPublicCert')
  for (const key of [
    'WaffoApiKey',
    'WaffoPrivateKey',
    'WaffoSandboxApiKey',
    'WaffoSandboxPrivateKey',
  ] as const) {
    if (current[key]) updates.push({ key, value: current[key] })
  }
  changedJson('WaffoPayMethods')

  changedJson('EpayGateways', 'payment_setting.epay_gateways')
  changedJson('PayPal', 'payment_setting.paypal')
  changedJson('platforms', 'ExternalPurchasePlatforms')
  return updates
}
