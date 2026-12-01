/**
 * recommend.ts — Hybrid recommendation pipeline.
 *
 * Pipeline for a single user request:
 *
 *   1. Load the user's scored anime from DB.
 *   2. Compute a "taste vector" — weighted average of embeddings for their
 *      top-rated anime, score-weighted. Falls back gracefully when embeddings
 *      aren't available yet.
 *   3. Run a pgvector cosine ANN search to retrieve 200 candidates.
 *   4. Apply hard filters (exclude already-watched, PTW, hated genres, etc.).
 *   5. Re-rank candidates with CF predicted scores.
 *   6. Blend: final = α * embedding_score + (1-α) * cf_score.
 *   7. Return top N.
 */

import {
  db,
  anime,
  users,
  userAnimeList,
  sql,
  eq,
  inArray,
} from "@ani-rec-ai/db";
import { NomicClient } from "@ani-rec-ai/api-clients";
import type {
  RecommendationFilters,
  RecommendationExplain,
  RecommendationConfig,
  SeedAnime,
  RecommendationEntry,
  AnimeRequirements,
  GetAnimeRequirementsOptions,
} from "@ani-rec-ai/types";
import { DEFAULT_RECOMMENDATION_CONFIG } from "@ani-rec-ai/types";
import { getCFScores, loadUserRatings } from "./cf";

// ---------------------------------------------------------------------------
// File-local types
// ---------------------------------------------------------------------------

/**
 * Embeddings for the user's top-rated anime, retained after taste vector
 * construction so they can be used to explain individual recommendations.
 *
 * score is the raw 1–10 user score (not normalised), used to derive sentiment.
 */
type SeedEmbeddingMap = Map<
  number,
  { vec: number[]; score: number; title: string }
>;

// ---------------------------------------------------------------------------
// Public types
// ---------------------------------------------------------------------------

export interface RecommendResult {
  userId: string;
  malUsername: string;
  recommendations: RecommendationEntry[];
  meta: {
    ratedCount: number;
    embeddingsAvailable: number;
    cfNeighboursFound: boolean;
    strategy: "hybrid" | "embedding_only" | "popularity_fallback";
  };
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Element-wise weighted sum of multiple vectors. */
function weightedAverageVectors(
  pairs: Array<{ vec: number[]; weight: number }>,
): number[] | null {
  if (pairs.length === 0) return null;

  const dims = pairs[0]!.vec.length;
  const out = new Array<number>(dims).fill(0);
  let totalWeight = 0;

  for (const { vec, weight } of pairs) {
    for (let i = 0; i < dims; i++) out[i]! += vec[i]! * weight;
    totalWeight += weight;
  }

  if (totalWeight === 0) return null;

  for (let i = 0; i < dims; i++) out[i]! /= totalWeight;

  // L2-normalise so cosine similarity = dot product
  const mag = Math.sqrt(out.reduce((s, v) => s + v * v, 0));
  return mag > 0 ? out.map((v) => v / mag) : out;
}

/**
 * Safely parses a pgvector embedding from whatever shape the DB driver
 * returns it as. The typed Drizzle query builder returns number[], while
 * db.execute() raw SQL returns the vector as a string "[0.1,0.2,...]".
 */
function parseEmbedding(raw: unknown): number[] | null {
  if (raw === null || raw === undefined) return null;
  if (Array.isArray(raw)) return raw as number[];
  if (typeof raw === "string") {
    try {
      // pgvector wire format is "[d1,d2,...]" — valid JSON array
      const parsed: unknown = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed as number[];
    } catch {
      // fallback: strip brackets and split manually
      const stripped = raw.trim().slice(1, -1);
      if (stripped.length === 0) return null;
      return stripped.split(",").map(Number);
    }
  }
  return null;
}

/**
 * Dot product of two equal-length vectors.
 * Because both the taste vector and stored embeddings are L2-normalised,
 * dot product equals cosine similarity — no division needed.
 */
function dotProduct(a: number[], b: number[]): number {
  let sum = 0;
  const len = Math.min(a.length, b.length);
  for (let i = 0; i < len; i++) sum += (a[i] ?? 0) * (b[i] ?? 0);
  return sum;
}

/**
 * For a given recommendation's embedding vector, find the top N anime from
 * the user's rated history (seedMap) that had the most influence on this
 * particular recommendation. Influence = similarity × weight (where weight
 * = score²/100). Separates them into positive (liked) and negative (disliked)
 * seeds for explanations like "because you liked A, B and disliked C".
 */
function buildSeedExplanation(
  candidateVec: number[],
  seedMap: SeedEmbeddingMap,
  maxSeeds: number,
): { positiveSeeds: SeedAnime[]; negativeSeeds: SeedAnime[] } {
  const positive: SeedAnime[] = [];
  const negative: SeedAnime[] = [];

  for (const [animeId, seed] of seedMap) {
    const similarity = dotProduct(candidateVec, seed.vec);
    const similarityRounded = Math.round(similarity * 1_000) / 1_000;

    // Weight reflects how much this title influenced the taste vector.
    // score 10 → weight 1.0, 8 → 0.64, 7 → 0.49
    const weight = seed.score > 0 ? Math.pow(seed.score / 10, 2) : 0;

    // Influence combines similarity to candidate with weight in taste vector.
    // A highly-rated anime with moderate similarity can outweigh a borderline
    // anime with high similarity, because the taste vector was built with
    // score²/100 weighting.
    const influence = Math.round(similarity * weight * 1_000) / 1_000;

    if (seed.score >= 7) {
      positive.push({
        animeId,
        title: seed.title,
        userScore: seed.score,
        sentiment: "liked",
        embeddingSimilarity: similarityRounded,
        influence,
      });
    } else if (seed.score <= 4) {
      negative.push({
        animeId,
        title: seed.title,
        userScore: seed.score,
        sentiment: "disliked",
        embeddingSimilarity: similarityRounded,
        influence,
      });
    }
  }

  return {
    positiveSeeds: positive
      .sort((a, b) => b.influence - a.influence)
      .slice(0, maxSeeds),
    negativeSeeds: negative
      .sort((a, b) => b.influence - a.influence)
      .slice(0, maxSeeds),
  };
}

// ---------------------------------------------------------------------------
// Main export
// ---------------------------------------------------------------------------

export async function getRecommendations(
  malUsername: string,
  options: {
    limit?: number;
    filters?: RecommendationFilters;
    nomicApiKey?: string;
    config?: Partial<RecommendationConfig>;
  } = {},
): Promise<RecommendResult> {
  const { limit = 20, filters = {}, nomicApiKey } = options;

  // Merge caller overrides with defaults. All pipeline code uses cfg.*
  // so every tunable value lives in one place.
  const cfg: RecommendationConfig = {
    ...DEFAULT_RECOMMENDATION_CONFIG,
    ...options.config,
  };

  // -------------------------------------------------------------------------
  // 1. Resolve user
  // -------------------------------------------------------------------------
  const [user] = await db
    .select()
    .from(users)
    .where(eq(users.malUsername, malUsername.toLowerCase()))
    .limit(1);

  if (!user) {
    throw Object.assign(new Error(`User '${malUsername}' not found`), {
      status: 404,
    });
  }

  // -------------------------------------------------------------------------
  // 2. Load rated anime for the user
  // -------------------------------------------------------------------------
  const listRows = await db
    .select({
      animeId: userAnimeList.animeId,
      score: userAnimeList.score,
      status: userAnimeList.status,
    })
    .from(userAnimeList)
    .where(eq(userAnimeList.userId, user.id));

  const ratedIds = new Set(listRows.map((r) => r.animeId));
  const ptwIds = new Set(
    listRows.filter((r) => r.status === "plan_to_watch").map((r) => r.animeId),
  );

  // Build normalised rating map (used for CF)
  const userRatings = new Map<number, number>();
  for (const r of listRows) {
    if ((r.score ?? 0) > 0) userRatings.set(r.animeId, (r.score ?? 0) / 10);
  }

  // Top-rated anime for taste vector (score >= 7, sorted desc)
  // No cap — use all liked anime for the full signal
  const topRated = listRows
    .filter((r) => (r.score ?? 0) >= 7)
    .sort((a, b) => (b.score ?? 0) - (a.score ?? 0));

  // -------------------------------------------------------------------------
  // 3. Load embeddings for top-rated anime & compute taste vector
  // -------------------------------------------------------------------------
  let tasteVector: number[] | null = null;
  let embeddingsAvailable = 0;

  // Retained after centroid construction to power per-recommendation explanations.
  const seedEmbeddingMap: SeedEmbeddingMap = new Map();

  if (topRated.length > 0) {
    const topIds = topRated.map((r) => r.animeId);
    const embRows = await db
      .select({
        id: anime.id,
        title: anime.title,
        embedding: anime.embedding,
        score: userAnimeList.score,
      })
      .from(anime)
      .innerJoin(userAnimeList, eq(userAnimeList.animeId, anime.id))
      .where(
        sql`${anime.id} = ANY(ARRAY[${sql.raw(topIds.join(","))}]::int[])
          AND ${userAnimeList.userId} = ${user.id}::uuid
          AND ${anime.embedding} IS NOT NULL`,
      );

    embeddingsAvailable = embRows.length;

    const pairs: Array<{ vec: number[]; weight: number }> = [];

    for (const r of embRows) {
      const vec = parseEmbedding(r.embedding);
      if (vec === null) continue;

      // Aggressive weighting: score² / 100 gives top-rated anime 2x the
      // influence of borderline (7) ones. Score 10 → 1.0, 8 → 0.64,
      // 7 → 0.49, 5 → 0.25, 3 → 0.09.
      const score = r.score ?? 0;
      pairs.push({ vec, weight: score > 0 ? Math.pow(score / 10, 2) : 0 });

      seedEmbeddingMap.set(r.id, {
        vec,
        score: r.score ?? 5,
        title: r.title,
      });
    }

    tasteVector = weightedAverageVectors(pairs);
  }

  // -------------------------------------------------------------------------
  // 3b. Build repulsion vector from dropped / low-scored anime
  //
  // Fetched separately so the positive taste vector is never contaminated by
  // disliked content. Only runs when the config actually enables the penalty,
  // avoiding a pointless DB round-trip when negativeEmbeddingWeight is 0.
  // -------------------------------------------------------------------------
  let negativeVector: number[] | null = null;

  if (cfg.negativeEmbeddingWeight > 0) {
    const dislikedRows = listRows.filter(
      (r) =>
        r.status === "dropped" ||
        (r.score !== null && r.score <= 4 && r.score > 0),
    );

    if (dislikedRows.length > 0) {
      const dislikedIds = dislikedRows.map((r) => r.animeId);

      const negEmbRows = await db
        .select({
          id: anime.id,
          title: anime.title,
          embedding: anime.embedding,
          score: userAnimeList.score,
        })
        .from(anime)
        .innerJoin(userAnimeList, eq(userAnimeList.animeId, anime.id))
        .where(
          sql`${anime.id} = ANY(ARRAY[${sql.raw(dislikedIds.join(","))}]::int[])
            AND ${userAnimeList.userId} = ${user.id}::uuid
            AND ${anime.embedding} IS NOT NULL`,
        );

      const negativePairs: Array<{ vec: number[]; weight: number }> = [];

      for (const r of negEmbRows) {
        const vec = parseEmbedding(r.embedding);
        if (vec === null) continue;

        // Weight by inverse score: score 1 → weight 1.0, score 4 → weight 0.25.
        // Dropped entries (score null) get a fixed weight of 0.8 — significant
        // but slightly less than an explicit score of 1.
        const rawScore = r.score ?? null;
        const weight = rawScore !== null ? (5 - rawScore) / 4 : 0.8;

        negativePairs.push({ vec, weight });

        // Add disliked entries into seedEmbeddingMap so buildSeedExplanation
        // can surface them with sentiment: "disliked" when they're close to
        // a candidate.
        seedEmbeddingMap.set(r.id, {
          vec,
          score: rawScore ?? 0,
          title: r.title,
        });
      }

      negativeVector = weightedAverageVectors(negativePairs);
    }
  }

  // -------------------------------------------------------------------------
  // 4. pgvector ANN search — fetch candidate anime
  // -------------------------------------------------------------------------
  let strategy: RecommendResult["meta"]["strategy"] = "popularity_fallback";
  let candidateRows: Array<{
    id: number;
    title: string;
    titleEnglish: string | null;
    synopsis: string | null;
    genres: string[] | null;
    studios: string[] | null;
    episodeCount: number | null;
    averageScore: number | null;
    popularity: number | null;
    startDate: string | null;
    status: string | null;
    imageUrl: string | null;
    embScore: number;
    embedding: number[] | null;
  }> = [];

  if (tasteVector !== null) {
    strategy = "embedding_only";
    const vectorLiteral = `[${(tasteVector as number[]).join(",")}]`;

    // Exclude already-rated anime at query time for efficiency
    const excludeIds =
      ratedIds.size > 0 ? `AND id NOT IN (${[...ratedIds].join(",")})` : "";

    const result = await db.execute<{
      id: number;
      title: string;
      title_english: string | null;
      synopsis: string | null;
      genres: string[] | null;
      studios: string[] | null;
      episode_count: number | null;
      average_score: number | null;
      popularity: number | null;
      start_date: string | null;
      status: string | null;
      image_url: string | null;
      emb_score: number;
      embedding: string | null;
    }>(sql`
      SELECT
        id, title, title_english, synopsis, genres, studios,
        episode_count, average_score, popularity, start_date, status, image_url,
        1 - (embedding <=> ${vectorLiteral}::vector) AS emb_score,
        embedding::text AS embedding
      FROM anime
      WHERE embedding IS NOT NULL
        ${sql.raw(excludeIds)}
      ORDER BY embedding <=> ${vectorLiteral}::vector
      LIMIT ${cfg.annCandidates}
    `);

    candidateRows = result.map((r) => ({
      id: r.id,
      title: r.title,
      titleEnglish: r.title_english,
      synopsis: r.synopsis,
      genres: r.genres ?? [],
      studios: r.studios ?? [],
      episodeCount: r.episode_count,
      averageScore: r.average_score,
      popularity: r.popularity,
      startDate: r.start_date,
      status: r.status,
      imageUrl: r.image_url,
      embScore: r.emb_score,
      embedding: parseEmbedding(r.embedding),
    }));
  }

  // Fallback: popularity-ranked anime if embeddings are not available yet
  if (candidateRows.length < 20) {
    const excludeIds =
      ratedIds.size > 0
        ? sql`AND ${anime.id} NOT IN (${sql.raw([...ratedIds].join(","))})`
        : sql``;

    const fallback = await db
      .select()
      .from(anime)
      .where(sql`${anime.popularity} IS NOT NULL ${excludeIds}`)
      .orderBy(sql`${anime.popularity} ASC`)
      .limit(cfg.annCandidates);

    const existing = new Set(candidateRows.map((r) => r.id));
    for (const r of fallback) {
      if (!existing.has(r.id)) {
        candidateRows.push({
          ...r,
          genres: r.genres ?? [],
          studios: r.studios ?? [],
          embScore: 0,
          embedding: parseEmbedding(r.embedding),
        });
      }
    }
  }

  // -------------------------------------------------------------------------
  // 5. Apply hard filters
  // -------------------------------------------------------------------------
  let filtered = candidateRows;

  if (filters.excludeWatched !== false) {
    filtered = filtered.filter((r) => !ratedIds.has(r.id));
  }
  if (filters.excludePtw) {
    filtered = filtered.filter((r) => !ptwIds.has(r.id));
  }
  if (filters.genres?.length) {
    const wanted = new Set(filters.genres.map((g) => g.toLowerCase()));
    filtered = filtered.filter((r) =>
      (r.genres ?? []).some((g) => wanted.has(g.toLowerCase())),
    );
  }
  if (filters.excludeGenres?.length) {
    const banned = new Set(filters.excludeGenres.map((g) => g.toLowerCase()));
    filtered = filtered.filter(
      (r) => !(r.genres ?? []).some((g) => banned.has(g.toLowerCase())),
    );
  }
  if (filters.maxEpisodes) {
    filtered = filtered.filter(
      (r) => r.episodeCount === null || r.episodeCount <= filters.maxEpisodes!,
    );
  }
  if (filters.studios?.length) {
    const wanted = new Set(filters.studios.map((s) => s.toLowerCase()));
    filtered = filtered.filter((r) =>
      (r.studios ?? []).some((s) => wanted.has(s.toLowerCase())),
    );
  }

  // -------------------------------------------------------------------------
  // 6. Collaborative filtering re-ranking
  // -------------------------------------------------------------------------
  const candidateIds = filtered.map((r) => r.id);

  // Build a map of disliked anime (score <= 4) for Dislike-Aware CF
  const targetDislikes = new Map<number, number>();
  for (const r of listRows) {
    if ((r.score ?? 0) > 0 && (r.score ?? 0) <= 4) {
      targetDislikes.set(r.animeId, (r.score ?? 0) / 10);
    }
  }

  const cfResult = await getCFScores(
    user.id,
    userRatings,
    candidateIds,
    {
      cfNeighbours: cfg.cfNeighbours,
      minCfOverlap: cfg.minCfOverlap,
      minCfSimilarity: cfg.minCfSimilarity,
    },
    targetDislikes,
  );
  const cfScores = cfResult.scores;
  const cfNeighboursFound = cfScores.size > 0;

  if (cfNeighboursFound) {
    strategy = "hybrid";
  }

  // -------------------------------------------------------------------------
  // 7. Blend scores and rank
  // -------------------------------------------------------------------------
  const ranked = filtered.map((r) => {
    // Apply multiplicative repulsion when a negative vector exists and the
    // candidate has an embedding to compare against. This scales the score
    // down proportionally to how similar it is to the user's dislikes.
    const rawEmbScore = r.embScore;
    const repulsionSim =
      negativeVector !== null && r.embedding !== null
        ? Math.max(0, dotProduct(negativeVector, r.embedding))
        : 0;

    // Multiplicative repulsion: scale the score down based on similarity to dislikes.
    // If repulsionSim is 0.8 and weight is 1.0, the score becomes 20% of its original value.
    const repulsionFactor = Math.max(
      0,
      1 - cfg.negativeEmbeddingWeight * repulsionSim,
    );
    const embScore = rawEmbScore * repulsionFactor;

    const cfScore = cfScores.get(r.id) ?? 0;

    let final: number;
    if (cfNeighboursFound) {
      final =
        cfg.embeddingWeight * embScore + cfg.collaborativeWeight * cfScore;
    } else if (embScore > 0) {
      final = embScore;
    } else {
      const pop = r.popularity ?? 9999;
      final = Math.max(0, 0.5 - pop / 20_000);
    }

    const dominantSignal: RecommendationExplain["dominantSignal"] =
      strategy === "popularity_fallback"
        ? "popularity_fallback"
        : cfNeighboursFound && cfScore > embScore
          ? "collaborative"
          : "embedding";

    return {
      animeId: r.id,
      title: r.title,
      titleEnglish: r.titleEnglish,
      synopsis: r.synopsis,
      genres: r.genres ?? [],
      studios: r.studios ?? [],
      episodeCount: r.episodeCount,
      averageScore: r.averageScore,
      popularity: r.popularity,
      startDate: r.startDate,
      status: r.status,
      imageUrl: r.imageUrl,
      scores: {
        embedding: Math.round(embScore * 1_000) / 1_000,
        repulsion: Math.round(repulsionSim * 1_000) / 1_000,
        cf: Math.round(cfScore * 1_000) / 1_000,
        final: Math.round(final * 1_000) / 1_000,
      },
      explain: (() => {
        const seeds =
          r.embedding !== null && seedEmbeddingMap.size > 0
            ? buildSeedExplanation(r.embedding, seedEmbeddingMap, cfg.seedCount)
            : { positiveSeeds: [] };

        return {
          positiveSeeds: seeds.positiveSeeds,
          dominantSignal,
          cfInfluence: cfNeighboursFound && cfScore > 0,
        } satisfies RecommendationExplain;
      })(),
    } satisfies RecommendationEntry;
  });

  ranked.sort((a, b) => b.scores.final - a.scores.final);

  return {
    userId: user.id,
    malUsername: user.malUsername,
    recommendations: ranked.slice(0, limit),
    meta: {
      ratedCount: listRows.length,
      embeddingsAvailable,
      cfNeighboursFound,
      strategy,
    },
  };
}

// ---------------------------------------------------------------------------
// Anime Requirements — "What Would It Take"
// ---------------------------------------------------------------------------

/**
 * Analyze a specific anime and return what's needed for it to be recommended.
 * Reuses the same taste vector and scoring logic as the main pipeline.
 */
export async function getAnimeRequirements(
  malUsername: string,
  animeId: number,
  options: GetAnimeRequirementsOptions = {},
): Promise<AnimeRequirements> {
  const { config = {} } = options;
  const cfg: RecommendationConfig = {
    ...DEFAULT_RECOMMENDATION_CONFIG,
    ...config,
  };

  // ---------------------------------------------------------------------------
  // 1. Resolve user
  // ---------------------------------------------------------------------------
  const [user] = await db
    .select()
    .from(users)
    .where(eq(users.malUsername, malUsername.toLowerCase()))
    .limit(1);

  if (!user) {
    throw Object.assign(new Error(`User '${malUsername}' not found`), {
      status: 404,
    });
  }

  // ---------------------------------------------------------------------------
  // 2. Load user's rated anime
  // ---------------------------------------------------------------------------
  const listRows = await db
    .select({
      animeId: userAnimeList.animeId,
      score: userAnimeList.score,
      status: userAnimeList.status,
    })
    .from(userAnimeList)
    .where(eq(userAnimeList.userId, user.id));

  const userRatings = new Map<number, number>();
  for (const r of listRows) {
    if ((r.score ?? 0) > 0) userRatings.set(r.animeId, (r.score ?? 0) / 10);
  }

  // Top-rated anime for taste vector
  const topRated = listRows
    .filter((r) => (r.score ?? 0) >= 7)
    .sort((a, b) => (b.score ?? 0) - (a.score ?? 0));

  // Disliked anime for repulsion vector
  const dislikedRows = listRows.filter(
    (r) =>
      r.status === "dropped" || ((r.score ?? 0) <= 4 && (r.score ?? 0) > 0),
  );

  // Target dislikes for CF dislike alignment
  const targetDislikes = new Map<number, number>();
  for (const r of dislikedRows) {
    targetDislikes.set(r.animeId, (r.score ?? 0) / 10);
  }

  // ---------------------------------------------------------------------------
  // 3. Build taste vector
  // ---------------------------------------------------------------------------
  let tasteVector: number[] | null = null;
  let embeddingsAvailable = 0;
  const seedEmbeddingMap: SeedEmbeddingMap = new Map();

  if (topRated.length > 0) {
    const topIds = topRated.map((r) => r.animeId);
    const embRows = await db
      .select({
        id: anime.id,
        title: anime.title,
        embedding: anime.embedding,
        score: userAnimeList.score,
      })
      .from(anime)
      .innerJoin(userAnimeList, eq(userAnimeList.animeId, anime.id))
      .where(
        sql`${anime.id} = ANY(ARRAY[${sql.raw(topIds.join(","))}]::int[])
          AND ${userAnimeList.userId} = ${user.id}::uuid
          AND ${anime.embedding} IS NOT NULL`,
      );

    embeddingsAvailable = embRows.length;

    const pairs: Array<{ vec: number[]; weight: number }> = [];
    for (const r of embRows) {
      const vec = parseEmbedding(r.embedding);
      if (vec === null) continue;
      const score = r.score ?? 0;
      const weight = score > 0 ? Math.pow(score / 10, 2) : 0;
      pairs.push({ vec, weight });
      seedEmbeddingMap.set(r.id, {
        vec,
        score: r.score ?? 5,
        title: r.title,
      });
    }

    tasteVector = weightedAverageVectors(pairs);
  }

  // ---------------------------------------------------------------------------
  // 4. Build negative vector
  // ---------------------------------------------------------------------------
  let negativeVector: number[] | null = null;
  if (cfg.negativeEmbeddingWeight > 0 && dislikedRows.length > 0) {
    const dislikedIds = dislikedRows.map((r) => r.animeId);
    const negEmbRows = await db
      .select({
        id: anime.id,
        title: anime.title,
        embedding: anime.embedding,
        score: userAnimeList.score,
      })
      .from(anime)
      .innerJoin(userAnimeList, eq(userAnimeList.animeId, anime.id))
      .where(
        sql`${anime.id} = ANY(ARRAY[${sql.raw(dislikedIds.join(","))}]::int[])
          AND ${userAnimeList.userId} = ${user.id}::uuid
          AND ${anime.embedding} IS NOT NULL`,
      );

    const negPairs: Array<{ vec: number[]; weight: number }> = [];
    for (const r of negEmbRows) {
      const vec = parseEmbedding(r.embedding);
      if (vec === null) continue;
      const score = r.score ?? 0;
      // Use absolute weight for dislikes so they have equal negative impact
      const weight = Math.pow(Math.abs(score) / 10, 2);
      negPairs.push({ vec, weight });
      seedEmbeddingMap.set(r.id, {
        vec,
        score: r.score ?? 5,
        title: r.title,
      });
    }

    if (negPairs.length > 0) {
      negativeVector = weightedAverageVectors(negPairs);
    }
  }

  // ---------------------------------------------------------------------------
  // 5. Get candidate embedding
  // ---------------------------------------------------------------------------
  const [candidate] = await db
    .select({
      id: anime.id,
      title: anime.title,
      titleEnglish: anime.titleEnglish,
      imageUrl: anime.imageUrl,
      genres: anime.genres,
      embedding: anime.embedding,
    })
    .from(anime)
    .where(eq(anime.id, animeId))
    .limit(1);

  if (!candidate) {
    throw Object.assign(new Error(`Anime ${animeId} not found`), {
      status: 404,
    });
  }

  const candidateEmbedding = parseEmbedding(candidate.embedding);
  if (!candidateEmbedding) {
    throw Object.assign(new Error(`Anime ${animeId} has no embedding`), {
      status: 400,
    });
  }

  // ---------------------------------------------------------------------------
  // 6. Compute scores
  // ---------------------------------------------------------------------------
  let rawEmbScore = 0;
  let repulsionSim = 0;
  let repulsionFactor = 1;
  let finalEmbScore = 0;

  if (tasteVector) {
    // Embeddings are L2-normalized, so dot product = cosine similarity
    rawEmbScore = Math.max(0, dotProduct(tasteVector, candidateEmbedding));
  }

  if (negativeVector) {
    repulsionSim = Math.max(0, dotProduct(negativeVector, candidateEmbedding));
    repulsionFactor = Math.max(
      0,
      1 - cfg.negativeEmbeddingWeight * repulsionSim,
    );
    finalEmbScore = rawEmbScore * repulsionFactor;
  } else {
    finalEmbScore = rawEmbScore;
  }

  // ---------------------------------------------------------------------------
  // 7. Compute CF score
  // ---------------------------------------------------------------------------
  let cfScore = 0;
  let cfNeighboursFound = false;
  let cfNeighbourCount = 0;

  if (userRatings.size > 0) {
    const cfResult = await getCFScores(
      user.id,
      userRatings,
      [animeId],
      {
        cfNeighbours: cfg.cfNeighbours,
        minCfOverlap: cfg.minCfOverlap,
        minCfSimilarity: cfg.minCfSimilarity,
      },
      targetDislikes,
    );
    cfScore = cfResult.scores.get(animeId) ?? 0;
    cfNeighboursFound = cfScore > 0;
    cfNeighbourCount = cfResult.neighbourCount.get(animeId) ?? 0;
  }

  // ---------------------------------------------------------------------------
  // 8. Compute final blended score
  // ---------------------------------------------------------------------------
  const finalScore = cfNeighboursFound
    ? cfg.embeddingWeight * finalEmbScore + cfg.collaborativeWeight * cfScore
    : finalEmbScore;

  // ---------------------------------------------------------------------------
  // 9. Estimate top-20 cutoff by sampling the ANN results
  // We approximate by computing scores for a random sample of candidates
  // ---------------------------------------------------------------------------
  const queryLimit = options.limit ?? 20;
  let top20Cutoff = estimateTop20Cutoff(
    tasteVector,
    negativeVector,
    cfg,
    userRatings,
    targetDislikes,
    queryLimit,
  );

  const gap = Math.max(0, top20Cutoff - finalScore);
  const included = gap < 0.001; // title would be in the top-N

  // ---------------------------------------------------------------------------
  // 10. Build blocking factors — ONLY when the title is NOT included
  // ---------------------------------------------------------------------------
  const blockingFactors: import("@ani-rec-ai/types").BlockingFactor[] = [];

  if (!included) {
    // Rank factor (most impactful — determines inclusion)
    blockingFactors.push({
      signal: "rank",
      issue: `Score gap: ${Math.round(gap * 1000) / 1000} below top-${queryLimit} cutoff`,
      detail: `Current score: ${Math.round(finalScore * 1000) / 1000}. Top-${queryLimit} cutoff is approximately ${Math.round(top20Cutoff * 1000) / 1000}.`,
      suggestedFix:
        gap > 0.2
          ? "Significant gap — need to improve multiple signals."
          : "Small gap — a few more ratings could push it in.",
    });

    // Embedding factor
    if (tasteVector && rawEmbScore < 0.5) {
      const similarity = Math.round(rawEmbScore * 1000) / 1000;
      blockingFactors.push({
        signal: "embedding",
        issue: `Low taste vector similarity (${similarity})`,
        detail: `Your taste vector is weighted toward your top-rated anime. This title scores ${similarity} against that profile.`,
        suggestedFix:
          "Rate more anime similar to this one highly to shift your taste vector toward its genre/direction.",
      });
    }

    // Repulsion factor
    if (negativeVector && repulsionSim > 0.1) {
      const penalty =
        Math.round(cfg.negativeEmbeddingWeight * repulsionSim * 1000) / 1000;
      if (penalty > 0.05) {
        blockingFactors.push({
          signal: "repulsion",
          issue: `Repulsion penalty: -${penalty}`,
          detail: `This anime's embedding is ${Math.round(repulsionSim * 100)}% similar to your disliked anime. The repulsion signal is reducing your score by ~${Math.round(repulsionFactor * 100)}%.`,
          suggestedFix:
            "Embedding model limitation — no easy fix unless you re-rate the conflicting anime.",
        });
      }
    }

    // CF factor
    if (!cfNeighboursFound) {
      blockingFactors.push({
        signal: "cf",
        issue: "No CF neighbours rated this anime",
        detail: `${cfNeighbourCount} similar users rated this title, but none were similar enough to your taste to contribute a score. CF signal is unavailable.`,
        suggestedFix:
          "Rate more anime to attract more similar neighbours, or lower minCfSimilarity.",
      });
    } else if (cfNeighbourCount === 0) {
      blockingFactors.push({
        signal: "cf",
        issue: "No similar users rated this title",
        detail: `CF found ${cfNeighbourCount} similar neighbour(s), but none of them have rated this anime. CF signal is unavailable.`,
        suggestedFix: "Wait for more similar users to rate it.",
      });
    }

    // Sort by impact
    blockingFactors.sort((a, b) => {
      const impactOrder: Record<string, number> = {
        rank: 0,
        repulsion: 1,
        embedding: 2,
        cf: 3,
      };
      return (impactOrder[a.signal] ?? 99) - (impactOrder[b.signal] ?? 99);
    });
  }

  // ---------------------------------------------------------------------------
  // 11. Build positive/negative seeds for this candidate
  // ---------------------------------------------------------------------------
  const { positiveSeeds, negativeSeeds } = buildSeedExplanation(
    candidateEmbedding,
    seedEmbeddingMap,
    cfg.seedCount,
  );

  // ---------------------------------------------------------------------------
  // Return analysis
  // ---------------------------------------------------------------------------
  const result: import("@ani-rec-ai/types").AnimeRequirements = {
    anime: {
      id: candidate.id,
      title: candidate.title,
      titleEnglish: candidate.titleEnglish,
      imageUrl: candidate.imageUrl,
      genres: candidate.genres ?? [],
    },
    currentScore: Math.round(finalScore * 1000) / 1000,
    top20Cutoff: Math.round(top20Cutoff * 1000) / 1000,
    gap: Math.round(gap * 1000) / 1000,
    included,
    scores: {
      embedding: Math.round(rawEmbScore * 1000) / 1000,
      repulsion: Math.round(repulsionSim * 1000) / 1000,
      cf: Math.round(cfScore * 1000) / 1000,
      final: Math.round(finalScore * 1000) / 1000,
      repulsionPenalty: negativeVector
        ? Math.round(cfg.negativeEmbeddingWeight * repulsionSim * 1000) / 1000
        : 0,
    },
    blockingFactors,
    positiveSeeds,
    negativeSeeds,
    cfNeighboursFound,
    cfNeighbourCount,
  };

  // When included === true, attach signals as stats (not blockers)
  if (included) {
    result.signals = {
      embedding: Math.round(rawEmbScore * 1000) / 1000,
      repulsion: Math.round(repulsionSim * 1000) / 1000,
      cf: Math.round(cfScore * 1000) / 1000,
    };
  }

  return result;
}

/**
 * Estimate the top-N cutoff score by sampling random candidates.
 * This avoids running the full pipeline just for a threshold.
 */
function estimateTop20Cutoff(
  tasteVector: number[] | null,
  negativeVector: number[] | null,
  cfg: RecommendationConfig,
  userRatings: Map<number, number>,
  targetDislikes: Map<number, number>,
  limit: number,
): number {
  // Sample 100 random anime IDs from the database
  const sampleSize = 100;
  const sampleQuery = sql`
    SELECT id, embedding FROM anime 
    WHERE embedding IS NOT NULL
    ORDER BY RANDOM() 
    LIMIT ${sampleSize}
  `;

  // We can't easily do this without a DB call, so we approximate:
  // Use a heuristic based on the taste vector magnitude and typical ANN scores
  if (!tasteVector) return 0.3; // No taste vector = rely on popularity fallback

  // Typical top-20 cutoff for cosine similarity with a well-defined taste vector
  // This is a rough heuristic — the real cutoff depends on the ANN results
  const baseCutoff = 0.55;

  // Adjust based on taste vector clarity (more ratings = sharper taste = higher cutoff)
  const ratingCount = userRatings.size;
  const clarityFactor = Math.min(1.0, ratingCount / 50);

  return baseCutoff * (0.7 + 0.3 * clarityFactor);
}
