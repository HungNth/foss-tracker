export type FeedPageSize = 50 | 100 | 300;
export const FEED_PAGE_SIZES: readonly FeedPageSize[] = [50, 100, 300];
export const DEFAULT_FEED_PAGE_SIZE: FeedPageSize = 300;

/** Clamp an arbitrary preference or query value to a supported feed page size. */
export function normalizePageSize(value: unknown): FeedPageSize {
  const n = typeof value === "number" ? value : Number(value);
  return FEED_PAGE_SIZES.includes(n as FeedPageSize) ? (n as FeedPageSize) : DEFAULT_FEED_PAGE_SIZE;
}
