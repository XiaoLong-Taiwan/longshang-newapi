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
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { createRsbuild, loadConfig } from '@rsbuild/core'
import { expect, test, vi } from 'vitest'

test('the production client receives the release version without other VITE variables', async () => {
  const version = 'v1.2.3-rc.4.5'
  const privateValue = 'unrelated-build-environment-value'
  const root = await mkdtemp(join(tmpdir(), 'web-build-version-'))
  vi.stubEnv('VITE_REACT_APP_VERSION', version)
  vi.stubEnv('VITE_OTHER_SETTING', privateValue)
  try {
    const { content } = await loadConfig({ envMode: 'production' })
    const builder = await createRsbuild({
      rsbuildConfig: {
        mode: 'production',
        source: {
          ...content.source,
          entry: { index: './src/lib/build-metadata.ts' },
        },
        output: {
          distPath: { root },
          filenameHash: false,
          cleanDistPath: true,
        },
        tools: { rspack: { output: { library: { type: 'commonjs2' } } } },
      },
    })
    const result = await builder.build()
    await result.close()
    const entry = join(root, 'static/js/index.js')
    const client = createRequire(import.meta.url)(
      entry
    ) as typeof import('../build-metadata')
    expect(client.getBuildRevision()).toContain(`.${version}.`)
    expect(await readFile(entry, 'utf8')).not.toContain(privateValue)
  } finally {
    vi.unstubAllEnvs()
    await rm(root, { recursive: true, force: true })
  }
})
