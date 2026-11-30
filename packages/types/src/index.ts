// packages/types/src/index.ts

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
  /** Similarity × weight (score²/100) — how much this title influenced the recommendation */
  influence: number;
}

export interface RecommendationEntry {
  animeId: number;
  title: string;
  titleEnglish: string | null;
  synopsis: string | null;
  genres: string[];
  studios: string[];
  episodeCount: number | null;
  averageScore: number | null;
  popularity: number | null;
  startDate: string | null;
  status: string | null;
  imageUrl: string | null;
  scores: {
    embedding: number; // cosine similarity after repulsion penalty (0-1)
    repulsion: number; // raw repulsion similarity before penalty scaling (0-1)
    cf: number; // CF predicted score normalised (0-1)
    final: number; // blended score used for ranking
  };
  /**
   * Declarative explanation of why this anime was recommended.
   * Populated when seeds are available (i.e. the user has rated anime
   * whose embeddings exist in the DB). May be absent on the popularity
   * fallback path.
   */
  explain?: RecommendationExplain;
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
  /** Top liked anime that boosted this recommendation, sorted by influence desc */
  positiveSeeds: SeedAnime[];
  dominantSignal: "embedding" | "collaborative" | "popularity_fallback";
  cfInfluence: boolean;
}

/**
 * Tuning knobs for the recommendation pipeline.
 *
 * Pass a partial object to getRecommendations() — it is merged with
 * DEFAULT_RECOMMENDATION_CONFIG so you only need to specify the fields
 * you want to override.
 *
 * Fields marked "active" are wired into the current pipeline.
 * Fields marked "reserved" are accepted and defaulted but have no effect
 * yet; they will be wired in subsequent refactoring steps.
 */
export interface RecommendationConfig {
  // ---- Blend weights (active) --------------------------------------------

  /** Relative weight of embedding cosine similarity in the final score. */
  embeddingWeight: number;

  /** Relative weight of collaborative filtering predicted score. */
  collaborativeWeight: number;

  // ---- Retrieval (active) ------------------------------------------------

  /** Number of pgvector ANN candidates to retrieve before filtering. */
  annCandidates: number;

  // ---- Explainability (active) -------------------------------------------

  /** How many seed anime to attach to each recommendation's explain block. */
  seedCount: number;

  // ---- CF neighbourhood tuning (reserved — wired in cf.ts step) ----------

  /** Maximum number of similar users considered per recommendation. */
  cfNeighbours: number;

  /** Minimum number of shared rated anime required to treat a user as a neighbour. */
  minCfOverlap: number;

  /** Minimum cosine similarity threshold for CF neighbourhood inclusion. */
  minCfSimilarity: number;

  /**
   * How strongly the repulsion vector (averaged embeddings of dropped /
   * low-scored anime) penalises candidates that resemble disliked content.
   *
   * 0.0 = repulsion disabled (default for backwards compat).
   * 0.3 = moderate penalty — recommended starting point.
   * 1.0 = strong penalty, may suppress borderline matches aggressively.
   *
   * The adjusted embedding score is:
   *   embScore - negativeEmbeddingWeight * repulsionSimilarity
   * clamped to [0, 1] before blending.
   */
  negativeEmbeddingWeight: number;
}

export const DEFAULT_RECOMMENDATION_CONFIG: RecommendationConfig = {
  // Blend
  embeddingWeight: 0.6,
  collaborativeWeight: 0.3,

  // Retrieval
  annCandidates: 300,

  // Explainability
  seedCount: 10,

  // CF
  cfNeighbours: 30,
  minCfOverlap: 5,
  minCfSimilarity: 0.2,

  // Negative signal — off by default so existing behaviour is unchanged
  negativeEmbeddingWeight: 0.3,
};

// ---------------------------------------------------------------------------
// Anime Requirements ("What Would It Take")
// ---------------------------------------------------------------------------

/** A blocking factor that prevents an anime from being recommended. */
export interface BlockingFactor {
  /** Which scoring signal is affected */
  signal: "embedding" | "repulsion" | "cf" | "rank";
  /** Short description of the problem */
  issue: string;
  /** Detailed explanation of why this matters */
  detail: string;
  /** Actionable suggestion to fix the problem */
  suggestedFix: string;
}

/** Score breakdown for a specific anime against the user's taste profile */
export interface AnimeScoreBreakdown {
  embedding: number; // raw taste vector similarity
  repulsion: number; // repulsion similarity before penalty
  cf: number; // CF predicted score (0 if no neighbours)
  final: number; // blended final score
  repulsionPenalty: number; // actual penalty applied
}

/** Full requirements analysis for a specific anime */
export interface AnimeRequirements {
  /** The anime being analyzed */
  anime: {
    id: number;
    title: string;
    titleEnglish?: string | null;
    imageUrl?: string | null;
    genres?: string[];
  };
  /** Current score and the top-20 cutoff */
  currentScore: number;
  top20Cutoff: number;
  /** How much the score needs to improve */
  gap: number;
  /** Whether this title WILL be included in the top-N recommendations */
  included: boolean;
  /** Score breakdown across all signals */
  scores: AnimeScoreBreakdown;
  /** Scored signals — present when included === true. Shows signal strengths and why the title matched. */
  signals?: { embedding: number; repulsion: number; cf: number };
  /** Blocking factors — only populated when included === false. Lists what's preventing recommendation. */
  blockingFactors: BlockingFactor[];
  /** Top liked seeds that contribute to the taste vector */
  positiveSeeds: SeedAnime[];
  /** Top disliked seeds that contribute to the repulsion vector */
  negativeSeeds: SeedAnime[];
  /** Whether CF neighbours were found for this anime */
  cfNeighboursFound: boolean;
  /** How many CF neighbours rated this anime */
  cfNeighbourCount: number;
}

/** Options for the getAnimeRequirements API function */
export interface GetAnimeRequirementsOptions {
  /** Top-N cutoff to estimate (default: 20) */
  limit?: number;
  /** Config override for scoring weights and thresholds */
  config?: Partial<RecommendationConfig>;
}
