import { Plus, Trash2 } from 'lucide-react'
import { Reorder } from 'motion/react'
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
import { useState } from 'react'
import { useFieldArray, useFormContext, useWatch } from 'react-hook-form'
import { useTranslation } from 'react-i18next'

import {
  AutoGroupOrderItem,
  GroupMoveButtons,
} from '@/components/auto-group-order-item'
import { Button } from '@/components/ui/button'
import { Combobox } from '@/components/ui/combobox'
import {
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from '@/components/ui/form'
import { Input } from '@/components/ui/input'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { toIntlLocale } from '@/i18n/languages'
import { formatNumber } from '@/lib/format'

import type { GroupHealthMonitor } from './defaults'

export function GroupHealthList(props: { routes: Record<string, string[]> }) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const [removed, setRemoved] = useState<{
    index: number
    row: GroupHealthMonitor
    revision: number
  } | null>(null)
  const form = useFormContext<{ monitors: GroupHealthMonitor[] }>()
  const rows = useFieldArray({ control: form.control, name: 'monitors' })
  const monitors = useWatch({ control: form.control, name: 'monitors' })
  const saving = form.formState.isSubmitting
  const groups = Object.keys(props.routes)
    .filter((group) => props.routes[group].length > 0)
    .sort()
  const selected = new Set(monitors.map((item) => item.group))
  const ids = rows.fields.map((row) => row.id)

  const move = (from: number, direction: 'up' | 'down') => {
    const to = from + (direction === 'up' ? -1 : 1)
    if (!saving && to >= 0 && to < ids.length) rows.move(from, to)
  }

  return (
    <div className='flex min-w-0 flex-col gap-4'>
      {form.formState.isDirty && (
        <p role='status' className='text-sm wrap-anywhere'>
          <strong>
            {t('Unsaved changes')} · {t('Preview')}
          </strong>{' '}
          {monitors
            .map((row, i) =>
              [formatNumber(i + 1, locale), row.name.trim() || '—'].join('. ')
            )
            .join(' → ')}
        </p>
      )}
      {removed &&
        form.formState.isDirty &&
        removed.revision === form.formState.submitCount &&
        !selected.has(removed.row.group) && (
          <div className='bg-muted flex flex-wrap items-center gap-2 rounded-md px-3 py-2 text-sm'>
            <span className='min-w-0 wrap-anywhere'>
              {removed.row.name || removed.row.group}
            </span>
            <Button
              type='button'
              disabled={saving}
              variant='outline'
              size='sm'
              onClick={() => {
                rows.insert(
                  Math.min(removed.index, monitors.length),
                  removed.row
                )
                setRemoved(null)
              }}
            >
              {t('Undo')}
            </Button>
          </div>
        )}
      <Reorder.Group
        as='ol'
        axis='y'
        values={ids}
        className='@container/monitors flex min-w-0 flex-col gap-3 empty:hidden'
        aria-label={t('Group status')}
        onReorder={(next) => {
          if (saving) return
          const to = next.findIndex((id, index) => id !== ids[index])
          if (to < 0) return
          const from = ids.indexOf(next[to])
          if (from >= 0) rows.move(from, to)
        }}
      >
        {rows.fields.map((row, index) => {
          const group = monitors[index]?.group
          const models = Object.hasOwn(props.routes, group)
            ? props.routes[group]
            : []
          const order = {
            group: group || t('Group'),
            index,
            count: ids.length,
            disabled: saving,
            onMove: move,
          }
          return (
            <AutoGroupOrderItem
              key={row.id}
              value={row.id}
              {...order}
              className='items-start p-3 @3xl/monitors:items-center'
              editor={
                <div className='grid min-w-0 items-start gap-4 @lg/monitors:grid-cols-2 @3xl/monitors:grid-cols-[repeat(3,minmax(0,1fr))_auto]'>
                  <FormField
                    control={form.control}
                    name={`monitors.${index}.group`}
                    rules={{ required: t('Select a group') }}
                    render={({ field }) => (
                      <FormItem className='min-w-0'>
                        <FormLabel>{t('Group')}</FormLabel>
                        <FormControl>
                          <Combobox
                            ref={field.ref}
                            options={groups
                              .filter(
                                (name) => name === group || !selected.has(name)
                              )
                              .map((value) => ({ value, label: value }))}
                            value={field.value}
                            onBlur={field.onBlur}
                            onValueChange={(value) => {
                              if (field.value === value) return
                              field.onChange(value ?? '')
                              form.setValue(`monitors.${index}.model`, '', {
                                shouldDirty: true,
                              })
                            }}
                            disabled={saving}
                            placeholder={t('Select a group')}
                          />
                        </FormControl>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                  <FormField
                    control={form.control}
                    name={`monitors.${index}.name`}
                    rules={{
                      validate: (value) =>
                        (value.trim().length > 0 &&
                          [...value.trim()].length <= 80) ||
                        t('Enter a public alias of up to 80 characters.'),
                    }}
                    render={({ field }) => (
                      <FormItem className='min-w-0'>
                        <FormLabel>{t('Public alias')}</FormLabel>
                        <FormControl>
                          <Input {...field} disabled={saving} aria-required />
                        </FormControl>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                  <FormField
                    control={form.control}
                    name={`monitors.${index}.model`}
                    rules={{
                      required: t('Select an enabled model for this group.'),
                    }}
                    render={({ field }) => (
                      <FormItem className='min-w-0'>
                        <FormLabel>{t('Idle check model')}</FormLabel>
                        <FormControl>
                          <Combobox
                            ref={field.ref}
                            options={models.map((value) => ({
                              value,
                              label: value,
                            }))}
                            value={field.value}
                            onBlur={field.onBlur}
                            onValueChange={(value) =>
                              field.onChange(value ?? '')
                            }
                            disabled={saving || !models.length}
                            placeholder={t('Search models...')}
                            emptyText={t('No models found')}
                          />
                        </FormControl>
                        {group &&
                          !models.includes(field.value) &&
                          field.value && (
                            <span
                              className='text-warning text-sm wrap-anywhere'
                              role='status'
                            >
                              {field.value} · {t('Unavailable')}
                            </span>
                          )}
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                  <div className='flex flex-wrap items-center justify-end gap-1 @lg/monitors:mt-6'>
                    <NativeSelect
                      aria-label={t('Position of {{name}}', {
                        name: order.group,
                      })}
                      value={index + 1}
                      onChange={(e) =>
                        rows.move(index, Number(e.currentTarget.value) - 1)
                      }
                      disabled={saving || ids.length === 1}
                    >
                      {ids.map((id, i) => (
                        <NativeSelectOption key={id} value={i + 1}>
                          {formatNumber(i + 1, locale)}
                        </NativeSelectOption>
                      ))}
                    </NativeSelect>
                    <GroupMoveButtons {...order} />
                    <Button
                      type='button'
                      variant='ghost'
                      disabled={saving}
                      onClick={() => {
                        setRemoved({
                          index,
                          row: { ...monitors[index] },
                          revision: form.formState.submitCount,
                        })
                        rows.remove(index)
                      }}
                    >
                      <Trash2 data-icon='inline-start' />
                      {t('Remove')}
                    </Button>
                  </div>
                </div>
              }
            />
          )
        })}
      </Reorder.Group>
      {!groups.length && (
        <p className='text-muted-foreground text-sm'>
          {t('No models available')}
        </p>
      )}
      <Button
        type='button'
        variant='outline'
        className='self-start'
        disabled={
          saving ||
          selected.has('') ||
          groups.every((group) => selected.has(group))
        }
        onClick={() => rows.append({ group: '', name: '', model: '' })}
      >
        <Plus data-icon='inline-start' />
        {t('Add group')}
      </Button>
    </div>
  )
}
