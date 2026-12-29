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
import { Plus, Trash2 } from 'lucide-react'
import { Reorder } from 'motion/react'
import { useMemo } from 'react'
import { useFieldArray, useFormContext, useWatch } from 'react-hook-form'
import { useTranslation } from 'react-i18next'

import {
  AutoGroupOrderItem,
  GroupMoveButtons,
} from '@/components/auto-group-order-item'
import { MultiSelect } from '@/components/multi-select'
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
import { ProviderIcon } from '@/features/pricing/components/provider-icon'
import { getLobeIconNames } from '@/lib/lobe-icon'

import type { ProviderFilters } from '../lib/model-square-filters'

export function ModelSquareCategoryList(props: {
  groups: string[]
  disabled: boolean
}) {
  const { t } = useTranslation()
  const { control } = useFormContext<ProviderFilters>()
  const rows = useFieldArray({ control, name: 'categories' })
  const categories = useWatch({ control, name: 'categories' })
  const selected = new Set(categories.flatMap((item) => item.groups))
  const available = props.groups.filter((name) => !selected.has(name))
  const groupOptions = available.map((value) => ({ value, label: value }))
  const ids = rows.fields.map((row) => row.id)
  // Only render the chosen icon so opening the menu doesn't load every SVG.
  const icons = useMemo(
    () => [
      { value: '', label: t('No icon') },
      ...getLobeIconNames().map((value) => ({ value, label: value })),
    ],
    [t]
  )

  const move = (from: number, direction: 'up' | 'down') => {
    const to = from + (direction === 'up' ? -1 : 1)
    if (!props.disabled && to >= 0 && to < ids.length) rows.move(from, to)
  }

  return (
    <div className='grid min-w-0 gap-3'>
      <Reorder.Group
        as='ol'
        axis='y'
        values={ids}
        className='grid min-w-0 gap-3 empty:hidden'
        onReorder={(next) => {
          if (props.disabled) return
          const to = next.findIndex((id, index) => id !== ids[index])
          const from = ids.indexOf(next[to])
          if (from >= 0) rows.move(from, to)
        }}
      >
        {rows.fields.map((row, index) => {
          const current = categories[index] ?? row
          const name = current.name.trim() || t('Category')
          const order = {
            group: name,
            index,
            count: ids.length,
            onMove: move,
            disabled: props.disabled,
          }
          return (
            <AutoGroupOrderItem
              {...order}
              key={row.id}
              value={row.id}
              className='items-start p-3'
              editor={
                <div
                  role='group'
                  aria-label={name}
                  className='grid min-w-0 items-start gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto]'
                >
                  <FormField
                    control={control}
                    name={`categories.${index}.name`}
                    render={({ field }) => (
                      <FormItem className='min-w-0'>
                        <FormLabel>{t('Category name')}</FormLabel>
                        <FormControl>
                          <Input
                            {...field}
                            disabled={props.disabled}
                            aria-required
                          />
                        </FormControl>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                  <FormField
                    control={control}
                    name={`categories.${index}.icon`}
                    render={({ field }) => (
                      <FormItem className='min-w-0'>
                        <FormLabel>{t('Icon')}</FormLabel>
                        <div className='flex min-w-0 items-center gap-2'>
                          {field.value && <ProviderIcon icon={field.value} />}
                          <FormControl>
                            <Combobox
                              className='min-w-0 flex-1'
                              options={icons}
                              value={field.value}
                              onValueChange={field.onChange}
                              disabled={props.disabled}
                              emptyText={t('No matching icons')}
                            />
                          </FormControl>
                        </div>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                  <div className='flex justify-end gap-1 max-sm:order-last sm:mt-6'>
                    <GroupMoveButtons {...order} />
                    <Button
                      type='button'
                      variant='ghost'
                      size='icon-sm'
                      disabled={props.disabled}
                      aria-label={t('Remove {{group}}', { group: name })}
                      onClick={() => rows.remove(index)}
                    >
                      <Trash2 aria-hidden />
                    </Button>
                  </div>
                  <FormField
                    control={control}
                    name={`categories.${index}.groups`}
                    render={({ field }) => (
                      <FormItem className='min-w-0 sm:col-span-full'>
                        <FormLabel className='sr-only'>{t('Groups')}</FormLabel>
                        <FormControl>
                          <MultiSelect
                            placeholder={t('Select groups')}
                            options={groupOptions}
                            selected={field.value}
                            onChange={field.onChange}
                            disabled={props.disabled}
                            maxVisibleChips={4}
                            className='[&_[data-slot=combobox-chip]]:max-w-full'
                          />
                        </FormControl>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                </div>
              }
            />
          )
        })}
      </Reorder.Group>
      {!ids.length && (
        <p role='status' className='text-muted-foreground text-sm'>
          {t('With no categories, groups are matched automatically by name.')}
        </p>
      )}
      {ids.length > 0 && available.length > 0 && (
        <p className='text-muted-foreground text-sm wrap-anywhere'>
          <strong>{t('Other')}</strong> · {available.join(' · ')}
        </p>
      )}
      <div className='flex flex-wrap justify-between gap-2'>
        <Button
          type='button'
          variant='outline'
          disabled={props.disabled}
          onClick={() => rows.append({ name: '', icon: '', groups: [] })}
        >
          <Plus data-icon='inline-start' aria-hidden />
          {t('Add category')}
        </Button>
        <Button
          type='button'
          variant='ghost'
          disabled={!ids.length || props.disabled}
          onClick={() => rows.replace([])}
        >
          {t('Restore defaults')}
        </Button>
      </div>
    </div>
  )
}
