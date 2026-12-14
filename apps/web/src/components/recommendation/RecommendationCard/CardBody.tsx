import { Chip } from "@/components/common";
import { cn } from "@/lib/utils";

interface CardBodyProps {
  title: string;
  titleEnglish: string | null;
  genres: string[];
  synopsis: string | null;
  className?: string;
}

export default function CardBody({
  title,
  titleEnglish,
  genres,
  synopsis,
  className,
}: CardBodyProps) {
  return (
    <div className={cn(className)}>
      <div className="mt-2 text-left flex flex-col items-start">
        <h1 className="font-bold text-slate-800 text-xl">{title}</h1>
        {titleEnglish && (
          <h2 className="text-slate-500 text-sm">{titleEnglish}</h2>
        )}
      </div>

      <div className="mt-2 flex flex-wrap items-start gap-1.5">
        {genres.map((genre, id) => (
          <Chip key={id} value={genre} />
        ))}
      </div>

      {synopsis && (
        <p className="mt-2 text-left text-sm text-slate-800 line-clamp-4">
          {synopsis}
        </p>
      )}
    </div>
  );
}
