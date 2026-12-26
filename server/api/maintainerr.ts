import type { MaintainerrSettings } from '@server/lib/settings';
import logger from '@server/logger';
import type { AxiosInstance } from 'axios';
import axios from 'axios';

export interface MaintainerrMedia {
  id: number;
  collectionId: number;
  plexId?: number; // v2 field
  mediaServerId?: string; // v3 field (renamed from plexId)
  tmdbId: number;
  addDate: string; // ISO 8601 date string
  image_path: string;
  isManual: boolean;
}

export interface MaintainerrCollection {
  id: number;
  plexId?: number; // v2 field
  mediaServerId?: string; // v3 field (renamed from plexId)
  libraryId: number;
  title: string;
  description: string;
  isActive: boolean;
  arrAction: number;
  visibleOnRecommended: boolean;
  visibleOnHome: boolean;
  deleteAfterDays: number;
  manualCollection: boolean;
  manualCollectionName: string;
  listExclusions: boolean;
  forceOverseerr: boolean;
  type: number;
  keepLogsForMonths: number;
  addDate: string;
  mediaCount?: number;
  handledMediaAmount: number;
  lastDurationInSeconds: number;
  tautulliWatchedPercentOverride: number | null;
  radarrSettingsId: number | null;
  sonarrSettingsId: number | null;
  media: MaintainerrMedia[];
}

class MaintainerrAPI {
  private axios: AxiosInstance;

  constructor(settings: MaintainerrSettings) {
    const protocol = settings.useSsl ? 'https' : 'http';
    const port = settings.port ? `:${settings.port}` : '';
    const urlBase = settings.urlBase ?? '';

    this.axios = axios.create({
      baseURL: `${protocol}://${settings.hostname}${port}${urlBase}`,
      headers: { 'X-Api-Key': settings.apiKey },
      timeout: 30000,
    });
  }

  /**
   * Fetch the FULL media list for one collection.
   *
   * The `media` array embedded in `GET /api/collections` is only a short
   * preview (the 2 most recently added items), so consumers that search it
   * for membership — e.g. the overlay engine's daysUntilAction lookup —
   * silently miss every other item. The paginated content endpoint returns
   * the complete roster; page through it, deduping by media id, until a
   * page adds nothing new (some Maintainerr versions ignore the page
   * parameter and return the full list on every page).
   */
  private async getCollectionMedia(
    collectionId: number,
    expectedCount?: number
  ): Promise<MaintainerrMedia[]> {
    const byId = new Map<number, MaintainerrMedia>();
    const maxPages = 200;

    for (let page = 0; page < maxPages; page++) {
      const response = await this.axios.get<{
        items: MaintainerrMedia[];
        totalSize?: number;
      }>(`/api/collections/media/${collectionId}/content/${page}`);

      const items = response.data?.items ?? [];
      if (items.length === 0) {
        break;
      }

      let added = 0;
      for (const item of items) {
        if (item && typeof item.id === 'number' && !byId.has(item.id)) {
          byId.set(item.id, item);
          added++;
        }
      }

      if (added === 0) {
        break;
      }
      if (expectedCount !== undefined && byId.size >= expectedCount) {
        break;
      }
    }

    return [...byId.values()];
  }

  public async getCollections(): Promise<MaintainerrCollection[]> {
    try {
      const response = await this.axios.get<MaintainerrCollection[]>(
        '/api/collections'
      );
      const collections = response.data;

      // Replace each collection's preview `media` with its full media
      // list. If the full fetch fails for a collection, keep the embedded
      // preview rather than failing the whole call.
      for (const collection of collections) {
        try {
          const fullMedia = await this.getCollectionMedia(
            collection.id,
            collection.mediaCount
          );
          if (fullMedia.length > 0) {
            collection.media = fullMedia;
          }
        } catch (e) {
          logger.warn(
            'Failed to fetch full media for Maintainerr collection; falling back to embedded preview',
            {
              label: 'Maintainerr API',
              collectionId: collection.id,
              errorMessage: e.message,
            }
          );
        }
      }

      return collections;
    } catch (e) {
      logger.error('Something went wrong fetching Maintainerr collections', {
        label: 'Maintainerr API',
        errorMessage: e.message,
      });
      throw e;
    }
  }
}

export default MaintainerrAPI;
