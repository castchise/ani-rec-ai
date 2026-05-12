export interface Anime {
  id: number; // MAL anime ID
  title: string;
  titleEnglish: string | null;
  synopsis: string | null;
  genres: string[];
  studios: string[];
  episodeCount: number | null;
  averageScore: number | null;
  popularity: number | null;
  startDate: string | null;
  status: AnimeStatus;
  imageUrl: string | null;
}

export type AnimeStatus =
  | "Finished Airing"
  | "Currently Airing"
  | "Not yet aired";

export type WatchStatus =
  | "completed"
  | "watching"
  | "on_hold"
  | "dropped"
  | "plan_to_watch";

export interface UserAnimeEntry {
  animeId: number;
  animeTitle?: string | null;
  score: number | null;
  status: WatchStatus;
  updatedAt: string;
}

export interface UserProfile {
  id: string;
  malUsername: string;
  listLastSynced: string | null;
}

export interface RecommendationResult {
  anime: Anime;
  score: number;
  reason: "cf" | "embedding" | "hybrid";
  confidence: number;
}

export interface RecommendationRequest {
  userId: string;
  limit?: number;
  filters?: RecommendationFilters;
}

export interface RecommendationFilters {
  excludePtw?: boolean;
  excludeWatched?: boolean;
  genres?: string[];
  excludeGenres?: string[];
  minScore?: number;
  maxEpisodes?: number;
  studios?: string[];
  yearRange?: [number, number];
}

/**
 * A single anime from the user's own list that semantically influenced
 * a given recommendation. Similarity is measured as cosine similarity
 * between the seed's embedding and the recommended anime's embedding.
 *
 * Sentiment thresholds:
 *   liked    — userScore >= 7
 *   disliked — userScore <= 4
 *   neutral  — 5 or 6 (included only when includeNeutralSeeds is true in config)
 */
export interface SeedAnime {
  animeId: number;
  title: string;
  userScore: number;
  sentiment: "liked" | "disliked" | "neutral";
  embeddingSimilarity: number;
}

/**
 * Declarative explanation of why a specific anime was recommended.
 *
 * seeds          — top N anime from the user's history closest to this
 *                  recommendation in embedding space, sorted by similarity desc.
 * dominantSignal — which scoring signal contributed most to the final score.
 * cfInfluence    — whether collaborative filtering had any meaningful contribution
 *                  (i.e. at least one CF neighbour rated this anime).
 */
export interface RecommendationExplain {
  seeds: SeedAnime[];
  dominantSignal: "embedding" | "collaborative" | "popularity_fallback";
  cfInfluence: boolean;
}
