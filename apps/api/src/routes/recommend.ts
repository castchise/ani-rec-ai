import { Hono } from "hono";
import { getRecommendations } from "../lib/recommend";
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
  /**
   * precision — trust the embedding signal more, use a larger CF neighbourhood.
   * Good when the user has many ratings and you want tighter semantic matches.
   */
  precision: {
    embeddingWeight: 0.6,
    collaborativeWeight: 0.4,
    cfNeighbours: 75,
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
  },

  strict: {
    embeddingWeight: 0.55,
    collaborativeWeight: 0.45,
    negativeEmbeddingWeight: 0.3,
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

  const limit = Math.min(Number(c.req.query("limit") ?? 20), 100);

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
