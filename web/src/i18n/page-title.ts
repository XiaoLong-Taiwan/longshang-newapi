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
import type { TFunction } from 'i18next'

const pageNames = new Map(
  Object.entries({
    '': 'Home',
    pricing: 'Model Square',
    rankings: 'Rankings',
    'channel-health': 'Group status',
    about: 'About',
    dashboard: 'Dashboard',
    keys: 'API Keys',
    'usage-logs': 'Usage Logs',
    wallet: 'Wallet',
    channels: 'Channels',
    users: 'Users',
    playground: 'Playground',
    profile: 'Profile',
    models: 'Models',
    'system-settings': 'System Settings',
    'system-info': 'System Info',
    subscriptions: 'Subscriptions',
    security: 'Security',
    'sign-in': 'Sign in',
    'sign-up': 'Sign up',
    'forgot-password': 'Forgot password',
    'redemption-codes': 'Redemption Codes',
    'task-plugins': 'Task plugins',
    'request-processing': 'Request processing',
    'privacy-policy': 'Privacy Policy',
    'user-agreement': 'User Agreement',
    setup: 'System setup wizard',
    reset: 'Reset password',
    chat: 'Chat',
  })
)

export function documentTitle(pathname: string, name: string, t: TFunction) {
  const key = pageNames.get(pathname.split('/')[1])
  return key ? `${t(key)} · ${name}` : name
}
