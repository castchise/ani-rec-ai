"use client";

import { use, useEffect, useState } from "react";
import { API_BASE } from "../../page";
import AnimeRequirements from "@/components/AnimeRequirements";
import { type AnimeRequirements as IAnimeRequirements } from "@ani-rec-ai/types";

interface Props {
  params: Promise<{ animeId: string; username: string }>;
}

export default function AnimeRequirementsPage({ params }: Props) {
  const { animeId, username } = use(params);

  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [animeRequirements, setAnimeRequirements] =
    useState<IAnimeRequirements | null>(null);

  useEffect(() => {
    async function loadRecommendations() {
      setIsLoading(true);

      try {
        const response = await fetch(
          `${API_BASE}/recommendations/${username}/anime/${animeId}/requirements?preset=wide_search_heavy`,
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

        const requirements = await response.json();

        setAnimeRequirements(requirements);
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
  }, []);

  return (
    <main className="min-h-screen  flex items-center justify-center p-6">
      {isLoading ? (
        <h1 className="text-black/50 text-2xl font-bold">
          Getting recommendations...
        </h1>
      ) : (
        <>
          {error && (
            <p className="text-red-400 text-xs px-1 flex items-start gap-1.5">
              <span className="mt-0.5 shrink-0">⚠</span>
              {error}
            </p>
          )}

          {animeRequirements && <AnimeRequirements {...animeRequirements} />}
        </>
      )}
    </main>
  );
}
