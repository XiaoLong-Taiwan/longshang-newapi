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
import { create } from 'zustand'

import { useAuthStore } from './auth-store'

type UsagePrivacy = {
  sensitiveVisible: boolean
  setSensitiveVisible: (visible: boolean) => void
}

// Only the display preference survives route changes. No identifiers or usage
// data are persisted, and a new sign-in starts with the default visibility.
export const useUsagePrivacy = create<UsagePrivacy>((set) => ({
  sensitiveVisible: true,
  setSensitiveVisible: (sensitiveVisible) => set({ sensitiveVisible }),
}))

useAuthStore.subscribe(({ auth }, { auth: previous }) => {
  if (
    auth.user?.id !== previous.user?.id ||
    auth.session?.sid !== previous.session?.sid
  ) {
    useUsagePrivacy.setState({ sensitiveVisible: true })
  }
})
