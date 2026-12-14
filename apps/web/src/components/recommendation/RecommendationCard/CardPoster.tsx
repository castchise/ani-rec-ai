import { Poster } from "@/components/common";
import { cn } from "@/lib/utils";
import { ViewTransition, Activity } from "react";

interface CardPosterProps {
  animeId: number;
  imageUrl: string | null;
  title: string;
  isDetailedViewOpen: boolean;
  className?: string;
}

export default function CardPoster({
  animeId,
  imageUrl,
  title,
  isDetailedViewOpen,
  className,
}: CardPosterProps) {
  return (
    <div className={cn("relative", className)}>
      <Activity mode={isDetailedViewOpen ? "hidden" : "visible"}>
        <ViewTransition name={`recommendation-${animeId}`} default="morph">
          <Poster src={imageUrl} title={title} width={250} height={350} />
        </ViewTransition>
      </Activity>

      {/* Underlaying poster which shown when details modal is opened */}
      <Poster
        src={imageUrl}
        title={title}
        width={250}
        height={350}
        className={cn(
          "absolute top-0 left-0",
          isDetailedViewOpen && "scale-110 -translate-x-2 -translate-y-5",
        )}
      />
    </div>
  );
}
