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
import { useTranslation } from 'react-i18next'

import { ENDPOINT_TEMPLATES } from '@/features/models/constants'
import { CodeSamplesSection } from '@/features/pricing/components/model-details-api'
import { ENDPOINT_TYPES } from '@/features/pricing/constants'

const exampleModel = {
  model_name: 'gpt-6.3-astra',
  supported_endpoint_types: [
    ENDPOINT_TYPES.OPENAI,
    ENDPOINT_TYPES.OPENAI_RESPONSE,
  ],
}

export function HeroTerminalDemo(props: { embedded?: boolean }) {
  const { t } = useTranslation()

  return (
    <section
      tabIndex={-1}
      id='home-code-samples'
      className={
        props.embedded ? 'min-w-0 scroll-mt-24' : 'scroll-mt-24 py-8 sm:py-10'
      }
    >
      <div className='mb-5 flex flex-wrap items-center justify-between gap-3 max-lg:px-3'>
        <h2 className='text-2xl font-semibold tracking-tight sm:text-3xl'>
          {t('Code samples')}
        </h2>
        <code className='text-muted-foreground text-sm wrap-anywhere'>
          {exampleModel.model_name}
        </code>
      </div>
      <div className='bg-card min-w-0 rounded-md border p-3 shadow-xs sm:p-5'>
        <CodeSamplesSection
          showToolbar
          showTitle={false}
          model={exampleModel}
          endpointMap={ENDPOINT_TEMPLATES}
        />
      </div>
    </section>
  )
}
