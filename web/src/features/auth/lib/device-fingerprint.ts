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
// Browser characteristics are hashed locally so registration never transmits
// the individual device characteristics.
export async function getDeviceFingerprint(): Promise<string> {
  const characteristics = JSON.stringify({
    userAgent: navigator.userAgent,
    language: navigator.language,
    languages: navigator.languages,
    platform: navigator.platform,
    hardwareConcurrency: navigator.hardwareConcurrency,
    maxTouchPoints: navigator.maxTouchPoints,
    screen: [screen.width, screen.height, screen.colorDepth],
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
  })
  if (!globalThis.crypto?.subtle) {
    const forge = await import('node-forge')
    return forge.md.sha256
      .create()
      .update(characteristics, 'utf8')
      .digest()
      .toHex()
  }
  const digest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(characteristics)
  )
  return Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, '0')
  ).join('')
}
