import { cn } from "@/lib/utils";
import { RecommendationExplain } from "@ani-rec-ai/types";
import Link from "next/link";

interface BasedOnListProps {
  explain: RecommendationExplain;
  className?: string;
}

export default function BasedOnList({ explain, className }: BasedOnListProps) {
  return (
    <div className={cn(className)}>
      <p className="font-semibold">Based on anime you&apos;ve liked:</p>

      <div className="mt-1 flex flex-wrap gap-1">
        {explain.positiveSeeds.map((positiveSeed) => (
          <Link
            key={positiveSeed.animeId}
            target="_blank"
            href={`https://myanimelist.net/anime/${positiveSeed.animeId}`}
            className="px-2 shrink-0 flex items-center rounded-sm border border-green-500 bg-green-50 text-sm gap-x-1 transition-colors hover:bg-green-100"
          >
            <p className="font-semibold">{positiveSeed.title}</p>
            <p>⸱</p>
            <p>
              [score: {positiveSeed.userScore}, influence:{" "}
              {positiveSeed.influence}]
            </p>
          </Link>
        ))}
      </div>
    </div>
  );
}
