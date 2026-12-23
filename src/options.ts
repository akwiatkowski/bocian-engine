// Art direction belongs to the viewer, not to the render3d geographic source.
export const seasons = ['spring','summer','autumn','winter'] as const
export const styles = ['European','Heritage','Diorama','Nordic','Abandoned','Rewilded'] as const
export type Season = typeof seasons[number]
export type Style = typeof styles[number]

export function options(query: URLSearchParams) {
  const season = seasons.find(value => value === query.get('season')) ?? 'summer'
  const style = styles.find(value => value === query.get('style')) ?? 'European'
  return { season, style, wet:query.has('wet') }
}
