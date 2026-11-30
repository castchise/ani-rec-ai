"use client";

import RecommendationCard from "@/components/RecommendationCard";
import { RecommendationEntry } from "@ani-rec-ai/types";
import { use, useEffect, useState } from "react";

export const API_BASE =
  process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:3001";
const RECOMMENDATIONS_LIMIT = "200";

const PRESETS = [
  { value: "", label: "Default (no preset)" },
  { value: "precision", label: "Precision (default)" },
  { value: "exploration", label: "Exploration" },
  { value: "strict", label: "Strict" },
  { value: "pure_embedding", label: "Pure Embedding (no CF)" },
  { value: "wide_search", label: "Wide Search (500 candidates)" },
  { value: "high_repulsion", label: "High Repulsion (anti-comedy)" },
  { value: "strict_cf", label: "Strict CF (super-neighbours)" },
  { value: "balanced_tight", label: "Balanced Tight" },
  { value: "niche_heavy", label: "Niche Heavy (90% embedding)" },
  { value: "wide_search_heavy", label: "Wide Search Heavy (1000 candidates)" },
  { value: "anti_comedy", label: "Anti-Comedy (disable CF)" },
] as const;
// export interface RecommendationEntry {
//   animeId: number;
//   title: string;
//   titleEnglish: string | null;
//   synopsis: string | null;
//   genres: string[];
//   studios: string[];
//   episodeCount: number | null;
//   averageScore: number | null;
//   popularity: number | null;
//   startDate: string | null;
//   status: string | null;
//   imageUrl: string | null;
//   scores: {
//     embedding: number; // cosine similarity (0-1)
//     cf: number; // CF predicted score normalised (0-1)
//     final: number; // blended score used for ranking
//   };
//   explain: RecommendationExplain
// }
// interface RecommendResult {
//   userId: string;
//   malUsername: string;
//   recommendations: RecommendationEntry[];
//   meta: {
//     ratedCount: number;
//     embeddingsAvailable: number;
//     cfNeighboursFound: boolean;
//     strategy: "hybrid" | "embedding_only" | "popularity_fallback";
//   };
// }

interface Props {
  params: Promise<{ username: string }>;
}

export default function RecommendationsPage({ params }: Props) {
  const { username } = use(params);

  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [animeRecommendations, setAnimeRecommendations] = useState<
    RecommendationEntry[]
  >([]);
  const [selectedPreset, setSelectedPreset] = useState("");

  useEffect(() => {
    async function loadRecommendations() {
      setIsLoading(true);

      try {
        const queryParams = new URLSearchParams({
          limit: RECOMMENDATIONS_LIMIT,
          excludeWatched: "false",
          excludePtw: "false",
          ...(selectedPreset && { preset: selectedPreset }),
        });

        const response = await fetch(
          `${API_BASE}/recommendations/${username}?${queryParams}`,
          {
            method: "GET",
            headers: { "Content-Type": "application/json" },
          },
        );

        if (response.status === 404) {
          setError(`Couldn't find recommendations for ${username}`);
          return;
        }

        if (!response.ok) {
          const data = await response.json().catch(() => ({}));
          throw new Error(
            (data as { error?: string }).error ??
              "Failed to retrieve recommendations. Please try again.",
          );
        }

        const { recommendations } = await response.json();
        setAnimeRecommendations(recommendations);
      } catch (err) {
        if (err instanceof Error) {
          setError(err.message);
        } else {
          setError("Something went wrong. Please try again.");
        }
      } finally {
        setIsLoading(false);
      }
    }

    loadRecommendations();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedPreset]);

  return (
    <main className="min-h-screen  flex items-center justify-center p-6">
      {isLoading ? (
        <h1 className="text-black/50 text-2xl font-bold">
          Getting recommendations...
        </h1>
      ) : (
        <div className="text-center">
          <p className="text-black/50 text-sm mb-2">Recommendations for</p>
          <h1 className="text-black text-2xl font-bold">
            {decodeURIComponent(username)}
          </h1>

          {error && (
            <p className="text-red-400 text-xs px-1 flex items-start gap-1.5">
              <span className="mt-0.5 shrink-0">⚠</span>
              {error}
            </p>
          )}

          <div className="mt-5 mb-4 flex justify-center">
            <select
              value={selectedPreset}
              onChange={(e) => setSelectedPreset(e.target.value)}
              className="px-4 py-2 rounded-lg border border-gray-300 bg-white text-black focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent"
            >
              {PRESETS.map((preset) => (
                <option key={preset.value} value={preset.value}>
                  {preset.label}
                </option>
              ))}
            </select>
          </div>

          <div className="mt-5 flex flex-wrap gap-5">
            {animeRecommendations.map((animeRecommendation) => (
              <RecommendationCard
                key={animeRecommendation.animeId}
                {...animeRecommendation}
              />
            ))}
          </div>
        </div>
      )}
    </main>
  );
}
