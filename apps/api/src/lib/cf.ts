/**
 * cf.ts — Memory-based user-user collaborative filtering.
 *
 * Algorithm:
 *   1. Load the target user's rated anime (normalised to 0-1).
 *   2. Find candidate users who share ≥ minCfOverlap rated anime with the target.
 *   3. Compute cosine similarity between each candidate and the target.
 *   4. For every unrated anime, predict: Σ(sim_i * score_i) / Σ(|sim_i|)
 *      (weighted average of similar users' scores).
 *   5. Return a Map<animeId, predictedScore> in [0,1] range.
 */

import { db, userAnimeList, sql } from "@ani-rec-ai/db";

/**
 * Infrastructure ceiling on how many candidate users are loaded from the DB
 * per request. Not exposed as a tuning knob — raising this beyond ~500 makes
 * the neighbourhood SQL query and the in-memory cosine computation noticeably
 * slower with diminishing quality returns.
 */
const MAX_CANDIDATE_USERS = 300;

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

/**
 * CF-specific subset of RecommendationConfig, accepted as an optional fourth
 * argument to getCFScores. When omitted, values fall back to the same defaults
 * as DEFAULT_RECOMMENDATION_CONFIG.
 */
interface CfConfig {
  cfNeighbours: number;
  minCfOverlap: number;
  minCfSimilarity: number;
}

const DEFAULT_CF_CONFIG: CfConfig = {
  cfNeighbours: 50,
  minCfOverlap: 3,
  minCfSimilarity: 0.1,
};

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/**
 * Cosine similarity between two sparse rating maps.
 * Only overlapping anime ids contribute to the dot product — this naturally
 * biases towards users who have rated more of the same titles.
 */
function cosineSim(a: Map<number, number>, b: Map<number, number>): number {
  let dot = 0;
  let magA = 0;

  for (const [id, sa] of a) {
    magA += sa * sa;
    const sb = b.get(id);
    if (sb !== undefined) dot += sa * sb;
  }

  let magB = 0;
  for (const [id] of a) {
    const sb = b.get(id);
    if (sb !== undefined) magB += sb * sb;
  }

  const denom = Math.sqrt(magA) * Math.sqrt(magB);
  return denom > 0 ? dot / denom : 0;
}

/**
 * Computes a "Dislike Alignment" score for a neighbour.
 * Neighbours who share our dislikes get a boost; neighbours who like what we hate get a penalty.
 */
function computeDislikeAlignment(
  targetDislikes: Map<number, number>,
  neighbourRatings: Map<number, number>,
): number {
  let alignment = 0;
  for (const [id, _score] of targetDislikes) {
    const nScore = neighbourRatings.get(id);
    if (nScore !== undefined) {
      if (nScore <= 0.4) {
        // Neighbour also dislikes (score <= 4)
        alignment += 1;
      } else if (nScore >= 0.7) {
        // Neighbour likes it (score >= 7)
        alignment -= 1;
      }
    }
  }
  return alignment;
}

/** Build a normalised (0-1) rating map from DB rows. */
function buildRatingMap(
  rows: { animeId: number; score: number | null }[],
): Map<number, number> {
  const map = new Map<number, number>();
  for (const r of rows) {
    if ((r.score ?? 0) > 0) {
      map.set(r.animeId, (r.score ?? 0) / 10);
    }
  }
  return map;
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * Compute collaborative-filtering predicted scores for a set of candidate anime.
 *
 * @param targetUserId   UUID of the user requesting recommendations.
 * @param targetRatings  Their rated anime as a normalised Map (id → 0-1 score).
 * @param candidateIds   Anime IDs to score (typically the pgvector top-N results).
 * @param config         Optional CF tuning — merged with DEFAULT_CF_CONFIG.
 * @returns              Map<animeId, predictedScore> — only contains IDs for which
 *                       at least one similar user has a rating.
 */
export interface CfScoresResult {
  scores: Map<number, number>;
  neighbourCount: Map<number, number>;
}

export async function getCFScores(
  targetUserId: string,
  targetRatings: Map<number, number>,
  candidateIds: number[],
  config?: Partial<CfConfig>,
  targetDislikes?: Map<number, number>,
): Promise<CfScoresResult> {
  if (targetRatings.size === 0 || candidateIds.length === 0) {
    return { scores: new Map(), neighbourCount: new Map() };
  }

  const { cfNeighbours, minCfOverlap, minCfSimilarity } = {
    ...DEFAULT_CF_CONFIG,
    ...config,
  };

  const targetAnimeIds = [...targetRatings.keys()];

  // -------------------------------------------------------------------------
  // Step 1: Find candidate users who overlap with the target user's list.
  // -------------------------------------------------------------------------
  const candidateResult = await db.execute<{ userId: string }>(sql`
    SELECT user_id AS "userId"
    FROM user_anime_list
    WHERE anime_id = ANY(ARRAY[${sql.raw(targetAnimeIds.join(","))}]::int[])
      AND user_id != ${targetUserId}::uuid
      AND score > 0
    GROUP BY user_id
    HAVING COUNT(*) >= ${minCfOverlap}
    ORDER BY COUNT(*) DESC
    LIMIT ${MAX_CANDIDATE_USERS}
  `);

  const candidateUserIds = candidateResult.map((r) => r.userId);
  if (candidateUserIds.length === 0)
    return { scores: new Map(), neighbourCount: new Map() };

  // -------------------------------------------------------------------------
  // Step 2: Load ratings for candidate users.
  // -------------------------------------------------------------------------
  const allNeeded = Array.from(new Set([...targetAnimeIds, ...candidateIds]));

  const ratingRows = await db
    .select({
      userId: userAnimeList.userId,
      animeId: userAnimeList.animeId,
      score: userAnimeList.score,
    })
    .from(userAnimeList)
    .where(
      sql`${userAnimeList.userId} = ANY(ARRAY[${sql.raw(
        candidateUserIds.map((id) => `'${id}'`).join(","),
      )}]::uuid[])
        AND ${userAnimeList.animeId} = ANY(ARRAY[${sql.raw(allNeeded.join(","))}]::int[])
        AND ${userAnimeList.score} > 0`,
    );

  // -------------------------------------------------------------------------
  // Step 3: Build per-user rating maps & compute similarity.
  // -------------------------------------------------------------------------
  const userMaps = new Map<string, Map<number, number>>();
  for (const row of ratingRows) {
    if (!userMaps.has(row.userId)) userMaps.set(row.userId, new Map());
    userMaps.get(row.userId)!.set(row.animeId, (row.score ?? 0) / 10);
  }

  const neighbours: Array<{ sim: number; ratings: Map<number, number> }> = [];

  for (const [, ratings] of userMaps) {
    const sim = cosineSim(targetRatings, ratings);

    // Compute Dislike Alignment if we have the data
    let dislikeAlignment = 0;
    if (targetDislikes) {
      dislikeAlignment = computeDislikeAlignment(targetDislikes, ratings);
    }

    // Combine cosine similarity with dislike alignment.
    // Dislike alignment is roughly -N to +N. We scale it to [-0.5, 0.5].
    const alignmentModifier = Math.max(
      -0.5,
      Math.min(0.5, dislikeAlignment * 0.2),
    );
    const finalSim = Math.max(0, Math.min(1, sim + alignmentModifier));

    if (finalSim >= minCfSimilarity) {
      neighbours.push({ sim: finalSim, ratings });
    }
  }

  // Keep only the K-nearest neighbours
  neighbours.sort((a, b) => b.sim - a.sim);
  const topK = neighbours.slice(0, cfNeighbours);

  // -------------------------------------------------------------------------
  // Step 4: Predict scores for candidate anime.
  // -------------------------------------------------------------------------
  const scores = new Map<number, number>();
  const neighbourCount = new Map<number, number>();

  for (const animeId of candidateIds) {
    if (targetRatings.has(animeId)) continue;

    let weightedSum = 0;
    let totalWeight = 0;
    let raterCount = 0;

    for (const { sim, ratings } of topK) {
      const s = ratings.get(animeId);
      if (s !== undefined) {
        weightedSum += sim * s;
        totalWeight += sim;
        raterCount++;
      }
    }

    if (totalWeight > 0) {
      scores.set(animeId, weightedSum / totalWeight);
    }
    neighbourCount.set(animeId, raterCount);
  }

  return { scores, neighbourCount };
}

/**
 * Build a normalised rating map for the given user from DB.
 * Exported so the recommendation route doesn't need to re-query.
 */
export async function loadUserRatings(
  userId: string,
): Promise<Map<number, number>> {
  const rows = await db
    .select({ animeId: userAnimeList.animeId, score: userAnimeList.score })
    .from(userAnimeList)
    .where(
      sql`${userAnimeList.userId} = ${userId}::uuid AND ${userAnimeList.score} > 0`,
    );

  return buildRatingMap(rows);
}
