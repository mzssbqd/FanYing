import { mainEpisodeIndex } from '../player/episode.ts'
import type { Watch } from './model.ts'
import type { Snapshot } from './sync.ts'

export function overview(library: Snapshot) {
  const latest = new Map<number, Watch>()
  const episodes = new Set<string>()
  for (const watch of Object.values(library.history)) {
    if (watch.deleted || watch.at <= library.cleared) continue
    const id = watch.show.id
    const previous = latest.get(id)
    if (!previous || previous.at < watch.at) latest.set(id, watch)

    // Count each episode once across sources, keeping specials separate from the main series.
    const { special, episode, label } = watch.entry
    const index = id > 0 ? mainEpisodeIndex(watch.entry) : episode
    episodes.add([id, special?.kind ?? 0, special?.index ?? index ?? label].join(':'))
  }
  const items = Object.values(library.items)
  const viewed = new Set(latest.keys())
  for (const item of items) if (item.watched || item.status === '看过') viewed.add(item.show.id)
  return {
    shows: viewed.size,
    episodes: episodes.size,
    following: items.filter((item) => item.status !== '未收藏').length,
    favorites: items.filter((item) => item.favorite).length,
    recent: [...latest.values()].sort((a, b) => b.at - a.at).slice(0, 3),
  }
}
