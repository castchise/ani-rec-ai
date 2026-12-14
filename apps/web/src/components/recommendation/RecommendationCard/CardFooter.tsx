import { MALButton } from "@/components/common";
import { MetadataInfo } from "@/components/recommendation";
import { cn } from "@/lib/utils";
import { RecommendationEntry } from "@ani-rec-ai/types";

interface CardFooterProps {
  animeId: number;
  metadata: Partial<RecommendationEntry>;
  className?: string;
}

export default function CardFooter({
  animeId,
  metadata,
  className,
}: CardFooterProps) {
  return (
    <div className={cn(className)}>
      <MetadataInfo meta={metadata} />
      <MALButton href={`https://myanimelist.net/anime/${animeId}`} />
    </div>
  );
}
