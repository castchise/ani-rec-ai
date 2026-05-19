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
 * the user's rated history (seedMap) that are closest to it in embedding
 * space. These become the declarative "because you liked/disliked X" seeds.
 */
function buildSeedExplanation(
  candidateVec: number[],
  seedMap: SeedEmbeddingMap,
  maxSeeds: number,
): SeedAnime[] {
  const scored: SeedAnime[] = [];

  for (const [animeId, seed] of seedMap) {
    const similarity = dotProduct(candidateVec, seed.vec);
    const sentiment: SeedAnime["sentiment"] =
      seed.score >= 7 ? "liked" : seed.score <= 4 ? "disliked" : "neutral";

    scored.push({
      animeId,
      title: seed.title,
      userScore: seed.score,
      sentiment,
      embeddingSimilarity: Math.round(similarity * 1_000) / 1_000,
    });
  }

  return scored
    .sort((a, b) => b.embeddingSimilarity - a.embeddingSimilarity)
    .slice(0, maxSeeds);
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
  const topRated = listRows
    .filter((r) => (r.score ?? 0) >= 7)
    .sort((a, b) => (b.score ?? 0) - (a.score ?? 0))
    .slice(0, 50);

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

      pairs.push({ vec, weight: (r.score ?? 5) / 10 });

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
  const cfScores = await getCFScores(user.id, userRatings, candidateIds, {
    cfNeighbours: cfg.cfNeighbours,
    minCfOverlap: cfg.minCfOverlap,
    minCfSimilarity: cfg.minCfSimilarity,
  });
  const cfNeighboursFound = cfScores.size > 0;

  if (cfNeighboursFound) {
    strategy = "hybrid";
  }

  // -------------------------------------------------------------------------
  // 7. Blend scores and rank
  // -------------------------------------------------------------------------
  const ranked = filtered.map((r) => {
    // Apply repulsion penalty when a negative vector exists and the candidate
    // has an embedding to compare against. Clamped to [0, 1] so a strong
    // repulsion signal can't produce a negative score that corrupts the blend.
    const rawEmbScore = r.embScore;
    const repulsionSim =
      negativeVector !== null && r.embedding !== null
        ? Math.max(0, dotProduct(negativeVector, r.embedding))
        : 0;
    const embScore = Math.max(
      0,
      rawEmbScore - cfg.negativeEmbeddingWeight * repulsionSim,
    );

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
      explain: {
        seeds:
          r.embedding !== null && seedEmbeddingMap.size > 0
            ? buildSeedExplanation(r.embedding, seedEmbeddingMap, cfg.seedCount)
            : [],
        dominantSignal,
        cfInfluence: cfNeighboursFound && cfScore > 0,
      } satisfies RecommendationExplain,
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
