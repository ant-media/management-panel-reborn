import type { ApplicationInfo } from './use-applications'

// Read from each app's DataStore, so in a cluster these are cluster-wide: the numbers the app views
// show. viewers null = a server older than viewerCount, never a fake 0.
export function appTotals(apps: ApplicationInfo[]) {
  return {
    streams: apps.reduce((n, a) => n + a.liveStreamCount, 0),
    viewers: apps.every(a => a.viewerCount != null) ? apps.reduce((n, a) => n + (a.viewerCount ?? 0), 0) : null,
  }
}
