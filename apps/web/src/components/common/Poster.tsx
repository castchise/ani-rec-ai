import { cn } from "@/lib/utils";
import Image from "next/image";

interface PosterProps {
  src: string | null;
  title: string;
  width: number;
  height: number;
  className?: string;
}

export default function Poster({
  src,
  title,
  width,
  height,
  className,
}: PosterProps) {
  if (!src) return;

  return (
    <div
      className={cn(
        "shrink-0 h-45 w-30 overflow-hidden rounded shadow-xl border border-slate-200 transition-all group-hover:scale-110 group-hover:-translate-x-2 group-hover:-translate-y-5",
        className,
      )}
    >
      <Image
        src={src}
        alt={title}
        width={width}
        height={height}
        className="w-full h-full"
      />
    </div>
  );
}
