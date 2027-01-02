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
import { createFileRoute, redirect } from '@tanstack/react-router'

import {
  formatHashSuffix,
  sameNormalizedPath,
} from '@/features/auth/lib/storage'

export const Route = createFileRoute('/(auth)/register')({
  beforeLoad: ({ location }) => {
    const rawMatchesWindow =
      typeof window !== 'undefined' &&
      sameNormalizedPath(window.location.pathname, location.pathname)
    const rawSearch =
      rawMatchesWindow && window.location.search
        ? window.location.search
        : location.searchStr
    const hashSuffix = rawMatchesWindow
      ? window.location.hash
      : formatHashSuffix(location.hash)
    throw redirect({
      href: `/sign-up${rawSearch}${hashSuffix}`,
      replace: true,
    })
  },
})
