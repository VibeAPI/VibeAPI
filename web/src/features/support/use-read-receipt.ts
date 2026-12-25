import { useEffect, useRef } from 'react'

import { request, supportPath } from './api'

// A notification, background tab or off-screen message is not a read receipt.
export function useReadReceipt(
  id: number,
  staff: boolean,
  latest: number,
  read: number,
  received: number
) {
  const marker = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const node = marker.current
    if (!node || latest <= read || !latest) return
    const receipt = (action: string) =>
      request(supportPath(id, staff, '/action'), 'post', {
        action,
        value: latest,
      }).catch(() => undefined)
    if (latest > received) void receipt('received')
    let visible = false,
      timer: ReturnType<typeof setTimeout> | undefined
    const refresh = () => {
      clearTimeout(timer)
      if (
        visible &&
        document.visibilityState === 'visible' &&
        document.hasFocus()
      ) {
        timer = setTimeout(() => void receipt('read'), 500)
      }
    }
    const observer = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting
      refresh()
    })
    observer.observe(node)
    window.addEventListener('focus', refresh)
    window.addEventListener('blur', refresh)
    document.addEventListener('visibilitychange', refresh)
    return () => {
      clearTimeout(timer)
      observer.disconnect()
      window.removeEventListener('focus', refresh)
      window.removeEventListener('blur', refresh)
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [id, staff, latest, read, received])
  return marker
}
