import { RecommendationEntry } from "@ani-rec-ai/types";
import Image from "next/image";
import Link from "next/link";
import React, { useState } from "react";
import { Nunito } from "next/font/google";
import RecommendationDetailedView from "./RecommendationDetailedView";

const nunito = Nunito({
  subsets: ["latin"],
});

export default function RecommendationCard(props: RecommendationEntry) {
  const {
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
  } = props;

  const [isDetailedViewOpen, setIsDetailedViewOpen] = useState(false);

  return (
    <>
      <div className={nunito.className}>
        <button
          type="button"
          onClick={() => setIsDetailedViewOpen(true)}
          className="cursor-pointer flex py-2 pr-4 group relative z-1 w-lg bg-white rounded-t  border border-slate-200"
        >
          {imageUrl && (
            <div className="shrink-0 h-50 w-35 overflow-hidden rounded shadow-xl border border-slate-200 scale-90 -translate-x-5 transition-all group-hover:scale-105 group-hover:-translate-x-7 group-hover:-translate-y-5">
              <Image
                src={imageUrl}
                alt={titleEnglish || title}
                width={200}
                height={350}
                className="w-full h-full"
              />
            </div>
          )}

          <div
            className="absolute -z-1 left-0 top-0 w-full h-full bg-no-repeat bg-size-[100%] bg-position-[center_top_25%] grayscale contrast-40 opacity-25 transition-all group-hover:grayscale-0 group-hover:opacity-50 group-hover:bg-size-[105%] ease-linear duration-250"
            style={{ backgroundImage: `url(${imageUrl})` }}
          >
            <div className="w-full h-full bg-linear-to-br from-white from-25% to-transparent" />
          </div>

          <div className="-ml-4 grow">
            <div className="mt-2 text-left flex flex-col items-start">
              <h1 className="font-bold text-slate-800 text-xl">{title}</h1>
              <h2 className="text-slate-500 text-sm">{titleEnglish}</h2>
            </div>

            <div className="mt-2 flex flex-wrap items-start gap-1.5">
              {genres.map((genre, id) => (
                <p
                  key={id}
                  className="py-1 px-2 font-semibold text-xs bg-white rounded-full text-slate-800"
                >
                  {genre}
                </p>
              ))}
            </div>

            <p className="mt-2 text-left text-sm text-slate-800 line-clamp-4">
              {synopsis}
            </p>
          </div>
        </button>

        <div className="py-1 px-2 h-10 w-full border rounded-b border-slate-200 bg-gray-100 flex items-center gap-2 text-sm text-slate-500">
          <p>{averageScore} Avg. Score</p>
          <p>⸱</p>
          <p>#{popularity} Popular</p>
          <p>⸱</p>
          <p>{status}</p>
          <p>⸱</p>
          <p>{episodeCount} Episodes</p>

          <Link
            href={`https://myanimelist.net/anime/${animeId}`}
            target="_blank"
            className="block ml-auto grayscale hover:grayscale-0"
          >
            <div className="h-7 w-7 bg-[#2e51a2] p-1 rounded text-white">
              <svg
                fill="#000000"
                role="img"
                viewBox="0 0 24 24"
                xmlns="http://www.w3.org/2000/svg"
                style={{ fill: "currentColor" }}
              >
                <title>MyAnimeList</title>
                <path d="M14.921 6.479c-.82 0-3.683 0-4.947 3.156-.662 1.652-.986 4.812.876 7.886l1.934-1.41s-.767-1.095-1.083-3.191h2.897l.022 3.19h2.604V8.835h-2.581v2.043l-2.46-.023s.413-2.408 2.877-2.336h2.454l-.572-2.04ZM0 6.528v9.624h2.348v-5.84l2.031 2.664 2.047-2.652v5.828h2.336V6.528H6.437L4.368 9.474 2.31 6.528Zm18.447.022v9.583h5.022L24 14.09h-3.232V6.55Z" />
              </svg>
            </div>
          </Link>
        </div>
      </div>

      <RecommendationDetailedView
        isOpen={isDetailedViewOpen}
        setIsOpen={setIsDetailedViewOpen}
        recommendation={props}
      />
    </>
  );
}
