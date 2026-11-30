import { Hono } from "hono";
import { getRecommendations, getAnimeRequirements } from "../lib/recommend";
import type {
  RecommendationFilters,
  RecommendationConfig,
} from "@ani-rec-ai/types";

export const recommendRouter = new Hono();

// ---------------------------------------------------------------------------
// Named presets — developer-facing shortcuts for common tuning scenarios.
// Each preset is a partial RecommendationConfig merged on top of the defaults
// inside getRecommendations(), so unspecified fields stay at their defaults.
//
// Usage: GET /recommendations/:username?preset=exploration
// ---------------------------------------------------------------------------
const PRESETS: Record<string, Partial<RecommendationConfig>> = {
  // -------------------------------------------------------
  // ORIGINAL PRESETS
  // -------------------------------------------------------

  /**
   * precision — trust the embedding signal more, use a larger CF neighbourhood.
   * Good when the user has many ratings and you want tighter semantic matches.
   */
  precision: {
    embeddingWeight: 0.6,
    collaborativeWeight: 0.4,
    cfNeighbours: 75,
    minCfOverlap: 10,
    minCfSimilarity: 0.4,
    negativeEmbeddingWeight: 0.5,
  },

  /**
   * exploration — widen the ANN search, lean slightly more on embeddings.
   * Surfaces less obvious titles outside the user's usual genres.
   */
  exploration: {
    embeddingWeight: 0.55,
    collaborativeWeight: 0.45,
    annCandidates: 350,
    cfNeighbours: 30,
    minCfOverlap: 10,
    minCfSimilarity: 0.4,
    negativeEmbeddingWeight: 0.5,
  },

  strict: {
    embeddingWeight: 0.55,
    collaborativeWeight: 0.45,
    cfNeighbours: 20,
    minCfOverlap: 10,
    minCfSimilarity: 0.5,
    negativeEmbeddingWeight: 0.5,
  },

  // -------------------------------------------------------
  // TESTING PRESETS
  // -------------------------------------------------------

  // -------------------------------------------------------
  // HYPOTHESIS: CF is the enemy. Your taste is niche, and
  // the "crowd" recommends popular comedy.
  // -------------------------------------------------------
  pure_embedding: {
    embeddingWeight: 1.0,
    collaborativeWeight: 0,
    cfNeighbours: 0, // effectively disables CF
    minCfOverlap: 999, // impossible threshold
    minCfSimilarity: 1.0, // impossible threshold
    negativeEmbeddingWeight: 1.0,
  },

  // -------------------------------------------------------
  // HYPOTHESIS: FMA/Frieren are at position 201+ in the ANN
  // list. We need to look further out.
  // -------------------------------------------------------
  wide_search: {
    embeddingWeight: 0.7,
    collaborativeWeight: 0.3,
    annCandidates: 500, // look 2.5x deeper
    cfNeighbours: 20,
    minCfOverlap: 10,
    minCfSimilarity: 0.4,
    negativeEmbeddingWeight: 0.5,
  },

  // -------------------------------------------------------
  // HYPOTHESIS: Repulsion isn't strong enough.
  // We need to crush comedy scores entirely.
  // -------------------------------------------------------
  high_repulsion: {
    embeddingWeight: 0.8,
    collaborativeWeight: 0.2,
    negativeEmbeddingWeight: 1.0, // max penalty
    cfNeighbours: 10,
    minCfOverlap: 10,
    minCfSimilarity: 0.5,
  },

  // -------------------------------------------------------
  // HYPOTHESIS: CF is actually useful, but your neighbours
  // are too loose. We need "super-neighbours".
  // -------------------------------------------------------
  strict_cf: {
    embeddingWeight: 0.3,
    collaborativeWeight: 0.7,
    cfNeighbours: 10,
    minCfOverlap: 20, // require 20 shared ratings
    minCfSimilarity: 0.8, // require 80% taste match
    negativeEmbeddingWeight: 0.5,
  },

  // -------------------------------------------------------
  // HYPOTHESIS: You need a middle ground.
  // -------------------------------------------------------
  balanced_tight: {
    embeddingWeight: 0.6,
    collaborativeWeight: 0.4,
    cfNeighbours: 20,
    minCfOverlap: 10,
    minCfSimilarity: 0.5,
    negativeEmbeddingWeight: 0.8,
  },

  // -------------------------------------------------------
  // HYPOTHESIS: Your taste is so strong that CF is noise.
  // Trust the embedding 90%.
  // -------------------------------------------------------
  niche_heavy: {
    embeddingWeight: 0.9,
    collaborativeWeight: 0.1,
    cfNeighbours: 5,
    minCfOverlap: 10,
    minCfSimilarity: 0.7,
    negativeEmbeddingWeight: 1.0, // strong repulsion for niche taste
  },

  // -------------------------------------------------------
  // HYPOTHESIS: The embedding model is wrong about genres.
  // We force it to look at a wider pool (1000 candidates)
  // to find FMA/Frieren even if they are further away.
  // -------------------------------------------------------
  wide_search_heavy: {
    embeddingWeight: 0.8,
    collaborativeWeight: 0.2,
    annCandidates: 1000, // look very deep
    cfNeighbours: 10,
    minCfOverlap: 10,
    minCfSimilarity: 0.5,
    negativeEmbeddingWeight: 0.5,
  },

  // -------------------------------------------------------
  // HYPOTHESIS: Anti-comedy specific.
  // -------------------------------------------------------
  anti_comedy: {
    embeddingWeight: 0.5,
    collaborativeWeight: 0.1,
    cfNeighbours: 0, // disable CF
    minCfOverlap: 999, // effectively disables CF
    minCfSimilarity: 1.0, // effectively disables CF
    negativeEmbeddingWeight: 1.0,
  },
};

// ---------------------------------------------------------------------------
// GET /recommendations/:username
//
// Query params:
//   limit          – max results (default: 20, max: 100)
//   excludeWatched – "false" to include already-watched (default: true)
//   excludePtw     – "true" to exclude plan-to-watch titles (default: false)
//   genres         – comma-separated genre whitelist (e.g. "Action,Romance")
//   excludeGenres  – comma-separated genre blacklist
//   maxEpisodes    – only show anime with ≤ N episodes
//   studios        – comma-separated studio whitelist
//   preset         – named config preset: "precision" | "exploration"
// ---------------------------------------------------------------------------
recommendRouter.get("/:username", async (c) => {
  const username = c.req.param("username");

  const limit = Math.min(Number(c.req.query("limit") ?? 20), 1000);

  const filters: RecommendationFilters = {
    excludeWatched: c.req.query("excludeWatched") !== "false",
    excludePtw: c.req.query("excludePtw") === "true",
  };

  const genres = c.req.query("genres");
  if (genres) filters.genres = genres.split(",").map((g) => g.trim());

  const excludeGenres = c.req.query("excludeGenres");
  if (excludeGenres)
    filters.excludeGenres = excludeGenres.split(",").map((g) => g.trim());

  const maxEpisodes = c.req.query("maxEpisodes");
  if (maxEpisodes) filters.maxEpisodes = Number(maxEpisodes);

  const studios = c.req.query("studios");
  if (studios) filters.studios = studios.split(",").map((s) => s.trim());

  // Resolve preset — unknown preset names are silently ignored so a typo
  // doesn't break the request, it just uses defaults.
  const presetName = c.req.query("preset");
  const config: Partial<RecommendationConfig> =
    presetName !== undefined ? (PRESETS[presetName] ?? {}) : {};

  try {
    const result = await getRecommendations(username, {
      limit,
      filters,
      config,
      nomicApiKey: process.env.NOMIC_API_KEY,
    });

    return c.json(result);
  } catch (err) {
    const e = err as { message: string; status?: number };
    const status = e.status ?? 500;
    return c.json({ error: e.message }, status as 404 | 500);
  }
});

// ---------------------------------------------------------------------------
// GET /recommendations/:username/anime/:animeId/requirements
//
// Query params:
//   preset  – named config preset (same as above)
//   limit   – top-N cutoff to estimate (default: 20)
// ---------------------------------------------------------------------------
recommendRouter.get("/:username/anime/:animeId/requirements", async (c) => {
  const username = c.req.param("username");
  const animeId = Number(c.req.param("animeId"));

  if (isNaN(animeId) || animeId < 0) {
    return c.json({ error: "Invalid anime ID" }, 400);
  }

  const limit = Math.min(Number(c.req.query("limit") ?? 20), 100);

  // Resolve preset
  const presetName = c.req.query("preset");
  const config: Partial<RecommendationConfig> =
    presetName !== undefined ? (PRESETS[presetName] ?? {}) : {};

  try {
    const result = await getAnimeRequirements(username, animeId, {
      limit,
      config,
    });

    return c.json(result);
  } catch (err) {
    const e = err as { message: string; status?: number };
    const status = e.status ?? 500;
    return c.json({ error: e.message }, status as 400 | 404 | 500);
  }
});
