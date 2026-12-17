import type { TFunction } from 'i18next'
import { z } from 'zod'

import { parseHttpStatusCodeRules } from '@/lib/http-status-code-rules'

export function createRoutingPolicySchema(t: TFunction) {
  return z.object({
    RetryTimes: z.number().int().min(0).max(99),
    AutomaticRetryStatusCodes: z
      .string()
      .refine(
        (value) => parseHttpStatusCodeRules(value).ok,
        t('Invalid status code rules')
      ),
    relay_first_output: z
      .object({
        enabled: z.boolean(),
        retry_until_client_disconnect: z.boolean(),
        hedge_delay_seconds: z
          .number()
          .nonnegative()
          .refine((value) => value === 0 || value >= 0.001),
        round_timeout_seconds: z.number().min(0.001),
        request_timeout_seconds: z
          .number()
          .nonnegative()
          .refine((value) => value === 0 || value >= 0.001),
        max_parallel_attempts: z.number().int().min(1).max(4),
        refill_on_failure: z.boolean(),
        cycle_delay_millis: z.number().int().min(25).max(2000),
      })
      .refine(
        (value) => value.round_timeout_seconds > value.hedge_delay_seconds,
        {
          message: t('The round timeout must exceed the backup delay'),
          path: ['round_timeout_seconds'],
        }
      ),
    channel_affinity_setting: z.object({
      enabled: z.boolean(),
      session_mode: z.enum(['', 'off', 'prefer', 'strict']),
      switch_on_success: z.boolean(),
      keep_on_channel_disabled: z.boolean(),
      max_entries: z.number().int().min(0),
      default_ttl_seconds: z.number().int().min(0),
      rules: z.string().superRefine((value, context) => {
        try {
          const rules: unknown = JSON.parse(value)
          if (!Array.isArray(rules)) {
            context.addIssue({
              code: 'custom',
              message: t('Rules JSON must be an array'),
            })
          }
        } catch {
          context.addIssue({
            code: 'custom',
            message: t('Invalid rules JSON format'),
          })
        }
      }),
    }),
  })
}

export type RoutingPolicyFormValues = z.infer<
  ReturnType<typeof createRoutingPolicySchema>
>

export function routingPolicyFormValues(
  options: Record<string, string>
): RoutingPolicyFormValues {
  const relayDefaults = {
    enabled: true,
    retry_until_client_disconnect: true,
    hedge_delay_seconds: 15,
    round_timeout_seconds: 25,
    request_timeout_seconds: 0,
    max_parallel_attempts: 3,
    refill_on_failure: true,
    cycle_delay_millis: 50,
  }
  let relay_first_output = relayDefaults
  try {
    relay_first_output = {
      ...relayDefaults,
      ...JSON.parse(options.RelayFirstOutputPolicy || '{}'),
    }
  } catch {
    relay_first_output = relayDefaults
  }
  return {
    RetryTimes: Number(options.RetryTimes),
    AutomaticRetryStatusCodes: options.AutomaticRetryStatusCodes,
    relay_first_output,
    channel_affinity_setting: {
      enabled: options['channel_affinity_setting.enabled'] === 'true',
      session_mode: (options['channel_affinity_setting.session_mode'] ||
        '') as RoutingPolicyFormValues['channel_affinity_setting']['session_mode'],
      switch_on_success:
        options['channel_affinity_setting.switch_on_success'] === 'true',
      keep_on_channel_disabled:
        options['channel_affinity_setting.keep_on_channel_disabled'] === 'true',
      max_entries: Number(options['channel_affinity_setting.max_entries']),
      default_ttl_seconds: Number(
        options['channel_affinity_setting.default_ttl_seconds']
      ),
      rules: options['channel_affinity_setting.rules'] || '[]',
    },
  }
}

export function routingPolicyOptions(
  values: RoutingPolicyFormValues
): Record<string, string> {
  return {
    RetryTimes: String(values.RetryTimes),
    AutomaticRetryStatusCodes: values.AutomaticRetryStatusCodes,
    RelayFirstOutputPolicy: JSON.stringify(values.relay_first_output),
    ...Object.fromEntries(
      Object.entries(values.channel_affinity_setting).map(([key, value]) => [
        `channel_affinity_setting.${key}`,
        String(value),
      ])
    ),
  }
}
