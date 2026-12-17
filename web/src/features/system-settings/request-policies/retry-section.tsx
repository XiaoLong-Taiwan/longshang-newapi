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
import { useFormContext, useWatch, type FieldPath } from 'react-hook-form'
import { useTranslation } from 'react-i18next'

import {
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from '@/components/ui/form'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'

import { SettingsCard } from '../components/settings-card'
import {
  SettingsSwitchContent,
  SettingsSwitchItem,
} from '../components/settings-form-layout'
import { safeNumberFieldProps } from '../utils/numeric-field'
import type { RoutingPolicyFormValues } from './routing-form'

export function RetrySection() {
  const { t } = useTranslation()
  const form = useFormContext<RoutingPolicyFormValues>()
  return (
    <SettingsCard title={t('Retry budget')} className='shadow-none'>
      <div className='space-y-4'>
        <FormField
          control={form.control}
          name='RetryTimes'
          render={({ field }) => (
            <FormItem>
              <FormLabel>{t('Maximum retries')}</FormLabel>
              <FormControl>
                <Input
                  type='number'
                  min={0}
                  max={99}
                  step={1}
                  {...safeNumberFieldProps(field)}
                />
              </FormControl>
              <FormDescription>
                {t('Excludes the first attempt. Counted per group.')}
              </FormDescription>
              <FormMessage />
            </FormItem>
          )}
        />
        <FormField
          control={form.control}
          name='AutomaticRetryStatusCodes'
          render={({ field }) => (
            <FormItem>
              <FormLabel>{t('Auto-retry status codes')}</FormLabel>
              <FormControl>
                <Input
                  {...field}
                  placeholder={t('e.g. 401, 403, 429, 500-599')}
                />
              </FormControl>
              <FormDescription>
                {t(
                  'Accepts comma-separated status codes and inclusive ranges.'
                )}
              </FormDescription>
              <FormMessage />
            </FormItem>
          )}
        />
        <FirstOutputFailoverSection />
      </div>
    </SettingsCard>
  )
}

function FirstOutputFailoverSection() {
  const { t } = useTranslation()
  const form = useFormContext<RoutingPolicyFormValues>()
  const retryUntilDisconnect = useWatch({
    control: form.control,
    name: 'relay_first_output.retry_until_client_disconnect',
  })
  const settings = [
    [
      'hedge_delay_seconds',
      t('Backup delay (seconds)'),
      t(
        'Start backups after this delay without valid output. Set 0 to start immediately.'
      ),
      0,
    ],
    [
      'round_timeout_seconds',
      t('Round timeout (seconds)'),
      t(
        'Measured from the primary start. Continue with other channels when this time expires.'
      ),
      0.001,
    ],
    [
      'request_timeout_seconds',
      t('Overall relay timeout (seconds)'),
      t(
        'Used when retry until client disconnects is disabled. Set 0 to use RELAY_REQUEST_TIMEOUT.'
      ),
      0,
    ],
    [
      'max_parallel_attempts',
      t('Maximum parallel attempts'),
      t('Includes the primary channel. Set 1 to retry channels sequentially.'),
      1,
    ],
    [
      'cycle_delay_millis',
      t('Retry cycle delay (milliseconds)'),
      t(
        'Wait before checking tried channels again. Channel cooldowns still apply.'
      ),
      25,
    ],
  ] as const
  return (
    <div className='border-border/70 mt-5 space-y-4 border-t pt-5'>
      <FormField
        control={form.control}
        name='relay_first_output.enabled'
        render={({ field }) => (
          <SettingsSwitchItem>
            <SettingsSwitchContent>
              <FormLabel>{t('First output failover')}</FormLabel>
              <FormDescription>
                {t(
                  'Start compatible backup channels while the primary is waiting. The first valid output wins and cancels pending attempts.'
                )}
              </FormDescription>
            </SettingsSwitchContent>
            <FormControl>
              <Switch checked={field.value} onCheckedChange={field.onChange} />
            </FormControl>
          </SettingsSwitchItem>
        )}
      />
      <div className='grid gap-4 sm:grid-cols-2'>
        {settings.map(([name, label, description, min]) => (
          <FormField
            key={name}
            control={form.control}
            name={
              `relay_first_output.${name}` as FieldPath<RoutingPolicyFormValues>
            }
            render={({ field }) => (
              <FormItem>
                <FormLabel>{label}</FormLabel>
                <FormControl>
                  <Input
                    type='number'
                    min={min}
                    disabled={
                      name === 'request_timeout_seconds' && retryUntilDisconnect
                    }
                    className='w-32'
                    {...safeNumberFieldProps(field)}
                  />
                </FormControl>
                <FormDescription>{description}</FormDescription>
                <FormMessage />
              </FormItem>
            )}
          />
        ))}
      </div>
      <FormField
        control={form.control}
        name='relay_first_output.retry_until_client_disconnect'
        render={({ field }) => (
          <SettingsSwitchItem>
            <SettingsSwitchContent>
              <FormLabel>{t('Retry until client disconnects')}</FormLabel>
              <FormDescription>
                {t(
                  'Retry temporary upstream failures without an overall deadline for replayable generation requests.'
                )}
              </FormDescription>
            </SettingsSwitchContent>
            <FormControl>
              <Switch checked={field.value} onCheckedChange={field.onChange} />
            </FormControl>
          </SettingsSwitchItem>
        )}
      />
      <FormField
        control={form.control}
        name='relay_first_output.refill_on_failure'
        render={({ field }) => (
          <SettingsSwitchItem>
            <SettingsSwitchContent>
              <FormLabel>{t('Replace failed attempts immediately')}</FormLabel>
              <FormDescription>
                {t(
                  'Give a freed parallel slot to the next eligible channel when an attempt fails.'
                )}
              </FormDescription>
            </SettingsSwitchContent>
            <FormControl>
              <Switch checked={field.value} onCheckedChange={field.onChange} />
            </FormControl>
          </SettingsSwitchItem>
        )}
      />
    </div>
  )
}
