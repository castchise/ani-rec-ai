"use client";

import { RecommendationEntry } from "@ani-rec-ai/types";
import { Nunito } from "next/font/google";
import { useState, startTransition } from "react";
import CardPoster from "./CardPoster";
import CardBody from "./CardBody";
import CardFooter from "./CardFooter";
import { RecommendationModal } from "@/components/RecommendationModal";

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
  } = props;

  const [isDetailedViewOpen, setIsDetailedViewOpen] = useState(false);

  const handleOpenModal = () => {
    startTransition(() => {
      setIsDetailedViewOpen(true);
    });
  };

  const handleCloseModal = () => {
    startTransition(() => {
      setIsDetailedViewOpen(false);
    });
  };

  return (
    <>
      <div className={nunito.className}>
        <button
          type="button"
          onClick={handleOpenModal}
          className="cursor-pointer flex py-2 pr-4 group relative z-1 w-lg bg-white rounded-t  border border-slate-200"
        >
          <CardPoster
            animeId={animeId}
            imageUrl={imageUrl}
            title={titleEnglish || title}
            isDetailedViewOpen={isDetailedViewOpen}
            className="h-50 w-35 -ml-5 shrink-0"
          />

          <div
            className="absolute -z-1 left-0 top-0 w-full h-full bg-no-repeat bg-size-[100%] bg-position-[center_top_25%] grayscale contrast-40 opacity-25 transition-all group-hover:grayscale-0 group-hover:opacity-50 group-hover:bg-size-[105%] ease-linear duration-250"
            style={{ backgroundImage: `url(${imageUrl})` }}
          >
            <div className="w-full h-full bg-linear-to-br from-white from-25% to-transparent" />
          </div>

          <CardBody
            title={title}
            titleEnglish={titleEnglish}
            genres={genres}
            synopsis={synopsis}
            className="-ml-2 grow"
          />
        </button>

        <CardFooter
          animeId={animeId}
          metadata={{ averageScore, popularity, status, episodeCount }}
          className="py-1 px-2 h-10 w-full border rounded-b border-slate-200 bg-gray-100 flex items-center gap-2 text-sm text-slate-500"
        />
      </div>

      <RecommendationModal
        isOpen={isDetailedViewOpen}
        onClose={handleCloseModal}
        recommendation={props}
      />
    </>
  );
}
