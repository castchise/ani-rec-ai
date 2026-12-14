import { RecommendationEntry } from "@ani-rec-ai/types";
import Link from "next/link";
import MetadataInfo from "@/components/recommendation/MetadataInfo";
import Chip from "@/components/common/Chip";

export default function DetailsBody(recommendation: RecommendationEntry) {
  const {
    animeId,
    title,
    titleEnglish,
    startDate,
    averageScore,
    popularity,
    status,
    episodeCount,
    genres,
    synopsis,
  } = recommendation;

  return (
    <>
      <div>
        <Link
          href={`https://myanimelist.net/anime/${animeId}`}
          target="_blank"
          className="group flex items-center text-xl font-bold text-slate-800 hover:underline hover:text-[#2e51a2]"
        >
          <svg
            xmlns="http://www.w3.org/2000/svg"
            fill="currentColor"
            width="1em"
            height="1em"
            viewBox="-5.5 0 32 32"
            version="1.1"
            aria-hidden="true"
            focusable="false"
            className="mr-1"
          >
            <path d="M15.656 8.5l-10.438 10.5 2.188 2.219 10.469-10.469 1.938 1.906c0.531 0.531 1 0.375 1-0.438v-5.656c0-0.5-0.438-0.969-0.969-0.969h-5.656c-0.813 0-1 0.469-0.469 1zM16.813 23.031v-7.094h2.375v7.906c0 1.406-1.156 2.563-2.563 2.563h-14.063c-1.406 0-2.563-1.156-2.563-2.563v-14.094c0-1.406 1.156-2.563 2.563-2.531h8.656v2.375h-7.844c-0.5 0-0.969 0.469-0.969 0.969v12.469c0 0.5 0.469 0.969 0.969 0.969h12.469c0.5 0 0.969-0.469 0.969-0.969z" />
          </svg>

          {title}
        </Link>

        {titleEnglish && (
          <p className="text-sm text-slate-500">{titleEnglish}</p>
        )}
      </div>

      <MetadataInfo
        meta={{
          startDate,
          averageScore,
          popularity,
          status,
          episodeCount,
        }}
      />

      <div className="flex flex-wrap items-start gap-1.5">
        {genres.map((genre, id) => (
          <Chip key={id} value={genre} />
        ))}
      </div>

      <div>
        <p className="font-semibold">Synopsis:</p>
        <p className="mt-1 max-h-48 overflow-y-auto text-sm text-slate-700">
          {synopsis}
        </p>
      </div>
    </>
  );
}
