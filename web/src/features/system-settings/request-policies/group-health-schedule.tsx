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
import { useFormContext } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { z } from 'zod'

import {
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from '@/components/ui/form'
import { Input } from '@/components/ui/input'

import { SettingsCard } from '../components/settings-card'
import { SettingsFormGrid } from '../components/settings-form-layout'
import { groupHealthScheduleFields } from './defaults'

type ScheduleValues = Record<
  (typeof groupHealthScheduleFields)[number]['name'],
  string
>

export function GroupHealthSchedule() {
  const { t } = useTranslation()
  const form = useFormContext<ScheduleValues>()
  const labels = {
    GroupHealthIntervalMinutes: t('Monitoring interval (minutes)'),
    GroupHealthRetryCount: t('Retries on failure'),
    GroupHealthRetryIntervalSeconds: t('Retry interval (seconds)'),
  }
  return (
    <SettingsCard
      title={t('Idle check settings')}
      description={t(
        'Set retries to 0 to stop after the first failure. Set the retry interval to 0 to retry immediately.'
      )}
      className='shadow-none'
    >
      <SettingsFormGrid className='items-start lg:grid-cols-3'>
        {groupHealthScheduleFields.map(({ name, min, max }) => (
          <FormField
            key={name}
            control={form.control}
            name={name}
            rules={{
              validate: (value) =>
                (/^\d+$/.test(value) &&
                  z.int().min(min).max(max).safeParse(Number(value)).success) ||
                t('Enter a whole number from {{min}} to {{max}}.', {
                  min,
                  max,
                }),
            }}
            render={({ field }) => (
              <FormItem>
                <FormLabel>{labels[name]}</FormLabel>
                <FormControl>
                  <Input
                    {...field}
                    type='number'
                    inputMode='numeric'
                    min={min}
                    max={max}
                    step={1}
                    disabled={form.formState.isSubmitting}
                    required
                  />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />
        ))}
      </SettingsFormGrid>
    </SettingsCard>
  )
}
