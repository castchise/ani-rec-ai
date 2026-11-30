import type { AnimeRequirements } from "@ani-rec-ai/types";
import Image from "next/image";
import Link from "next/link";

export default function AnimeRequirements({
  anime,
  currentScore,
  top20Cutoff,
  gap,
  scores,
  blockingFactors,
  positiveSeeds,
  negativeSeeds,
  cfNeighboursFound,
  cfNeighbourCount,
}: AnimeRequirements) {
  if (!anime || !currentScore) return null;

  return (
    <div className="w-6xl bg-white rounded-lg shadow border border-slate-200 overflow-hidden">
      {/* Header */}
      <div className="p-4 border-b border-slate-100">
        <div className="flex items-start gap-4">
          {anime.imageUrl && (
            <div className="w-16 h-24 shrink-0">
              <Image
                src={anime.imageUrl}
                alt={anime.title}
                width={64}
                height={96}
                className="w-full h-full rounded object-cover"
              />
            </div>
          )}
          <div className="flex-1">
            <h3 className="font-semibold text-lg">{anime.title}</h3>
            {anime.titleEnglish && (
              <p className="text-sm text-slate-500">{anime.titleEnglish}</p>
            )}
            {anime.genres && anime.genres.length > 0 && (
              <div className="flex flex-wrap gap-1 mt-1">
                {anime.genres.slice(0, 5).map((genre) => (
                  <span
                    key={genre}
                    className="text-xs bg-slate-100 text-slate-600 px-2 py-0.5 rounded"
                  >
                    {genre}
                  </span>
                ))}
              </div>
            )}
          </div>
          <div className="text-right">
            <div className="text-2xl font-bold text-slate-900">
              {currentScore.toFixed(2)}
            </div>
            <div className="text-xs text-slate-500">current score</div>
          </div>
        </div>
      </div>

      {/* Score Breakdown */}
      <div className="p-4 bg-slate-50 border-b border-slate-100">
        <h4 className="text-sm font-medium text-slate-700 mb-2">
          Score Breakdown
        </h4>
        <div className="flex items-center gap-2 text-sm">
          <span className="text-blue-600 font-medium">
            Embedding: {scores.embedding.toFixed(2)}
          </span>
          <span className="text-slate-400">+</span>
          <span className="text-red-500 font-medium">
            Repulsion: -{scores.repulsionPenalty.toFixed(2)}
          </span>
          {cfNeighboursFound && (
            <>
              <span className="text-slate-400">+</span>
              <span className="text-purple-600 font-medium">
                CF: {scores.cf.toFixed(2)}
              </span>
            </>
          )}
          <span className="text-slate-400">=</span>
          <span className="text-slate-900 font-bold">
            {scores.final.toFixed(2)}
          </span>
        </div>
        <div className="mt-2 text-xs text-slate-500">
          Target: {top20Cutoff.toFixed(2)} | Gap:{" "}
          {gap > 0 ? `+${gap.toFixed(2)}` : "✓ Met"}
        </div>
      </div>

      {/* Blocking Factors */}
      {blockingFactors.length > 0 && (
        <div className="p-4 border-b border-slate-100">
          <h4 className="text-sm font-medium text-slate-700 mb-3">
            What&apos;s holding it back:
          </h4>
          <div className="space-y-3">
            {blockingFactors.map((factor, idx) => (
              <div key={idx} className="border border-slate-200 rounded-lg p-3">
                <div className="flex flex-col items-start gap-2">
                  <div className="flex gap-2 items-center">
                    <span
                      className={`text-xs font-medium px-2 py-0.5 rounded ${
                        factor.signal === "rank"
                          ? "bg-orange-100 text-orange-700"
                          : factor.signal === "repulsion"
                            ? "bg-red-100 text-red-700"
                            : factor.signal === "embedding"
                              ? "bg-blue-100 text-blue-700"
                              : "bg-purple-100 text-purple-700"
                      }`}
                    >
                      {factor.signal.toUpperCase()}
                    </span>
                    <p className="text-sm font-medium text-slate-900">
                      {factor.issue}
                    </p>
                  </div>
                  <div className="flex-1">
                    <p className="text-xs text-slate-600 mt-1">
                      {factor.detail}
                    </p>
                    <p className="text-xs text-green-700 mt-1 font-medium">
                      💡 {factor.suggestedFix}
                    </p>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Positive Seeds */}
      {positiveSeeds.length > 0 && (
        <div className="p-4 border-b border-slate-100">
          <h4 className="text-sm font-medium text-green-700 mb-2">
            ✓ Your taste vector is driven by:
          </h4>
          <div className="flex flex-wrap gap-2">
            {positiveSeeds.map((seed) => (
              <Link
                key={seed.animeId}
                href={`https://myanimelist.net/anime/${seed.animeId}`}
                target="_blank"
                className="text-xs text-green-700 hover:text-green-800 hover:underline"
              >
                {seed.title} ({seed.influence})
              </Link>
            ))}
          </div>
        </div>
      )}

      {/* Negative Seeds */}
      {negativeSeeds.length > 0 && (
        <div className="p-4 border-b border-slate-100">
          <h4 className="text-sm font-medium text-red-500 mb-2">
            ✗ Repulsion from:
          </h4>
          <div className="flex flex-wrap gap-2">
            {negativeSeeds.map((seed) => (
              <Link
                key={seed.animeId}
                href={`https://myanimelist.net/anime/${seed.animeId}`}
                target="_blank"
                className="text-xs text-red-500 hover:text-red-600 hover:underline"
              >
                {seed.title} ({seed.influence})
              </Link>
            ))}
          </div>
        </div>
      )}

      {/* MAL Link */}
      <div className="p-4 bg-slate-50 text-center">
        <Link
          href={`https://myanimelist.net/anime/${anime.id}`}
          target="_blank"
          className="text-sm text-blue-600 hover:text-blue-700 font-medium"
        >
          View on MAL →
        </Link>
      </div>
    </div>
  );
}
