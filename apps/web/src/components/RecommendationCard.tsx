import { RecommendationEntry } from "@ani-rec-ai/types";
import Image from "next/image";
import Link from "next/link";
import React from "react";

export default function RecommendationCard({
  imageUrl,
  titleEnglish,
  title,
  genres,
  synopsis,
  animeId,
  averageScore,
  popularity,
  status,
  episodeCount,
  explain,
}: RecommendationEntry) {
  return (
    <div className="max-w-150 bg-white  rounded overflow-hidden shadow border border-slate-100">
      <div className="flex h-75">
        {imageUrl && (
          <div className="w-50">
            <Image
              src={imageUrl}
              alt={titleEnglish || title}
              width={250}
              height={250}
              className="w-full h-full"
            />
          </div>
        )}

        <div className="px-3 py-4 w-100 flex flex-col items-start">
          <div className="w-full h-full flex gap-x-5 items-start justify-between">
            <div className="h-full flex flex-col items-start text-left">
              <h2 className="font-semibold text-2xl">{title}</h2>
              <h3 className="text-black/50 text-sm">{titleEnglish}</h3>

              <div className="flex flex-wrap gap-x-2">
                {genres.map((genre, id) => (
                  <p
                    key={id}
                    className="p-1 mt-3 font-semibold text-xs bg-slate-200 rounded"
                  >
                    {genre}
                  </p>
                ))}
              </div>

              <p className="mt-3 line-clamp-4 text-left">{synopsis}</p>

              <Link
                href={`https://myanimelist.net/anime/${animeId}`}
                target="_blank"
                className="mt-auto underline text-blue-700"
              >
                Continue on MAL
              </Link>
            </div>

            <div>
              <div className="bg-slate-200 p-4 rounded-sm">
                <h3 className="font-bold text-4xl">{averageScore}</h3>
                <h3 className="text-black/50 text-xs">#{popularity} popular</h3>
              </div>
              <p className="p-1 mt-3 font-semibold text-xs bg-slate-200 rounded">
                {status}
              </p>
              <p className="mt-0.5 text-xs">Episodes: {episodeCount}</p>
            </div>
          </div>
        </div>
      </div>

      <div className="h-0.5 w-full bg-slate-100" />

      {explain && explain.positiveSeeds.length > 0 && (
        <div className="w-full py-1 px-2">
          <p className="text-sm text-left text-slate-700">
            You've got this recommendation because you've liked:
          </p>
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 mt-1">
            {explain.positiveSeeds.map(({ animeId, title, influence }) => (
              <Link
                key={animeId}
                href={`https://myanimelist.net/anime/${animeId}`}
                target="_blank"
                className="text-xs text-green-700 hover:text-green-800 hover:underline truncate max-w-40"
              >
                {title} <span className="text-slate-400">({influence})</span>
              </Link>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
