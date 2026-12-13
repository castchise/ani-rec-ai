import {
  startTransition,
  ViewTransition,
  useState,
  useEffect,
  useLayoutEffect,
  Activity,
  useRef,
} from "react";
import Image from "next/image";
import { RecommendationEntry } from "@ani-rec-ai/types";
import { cn } from "@/lib/utils";
import { CSSTransition } from "react-transition-group";
import { Nunito } from "next/font/google";
import Link from "next/link";

const nunito = Nunito({
  subsets: ["latin"],
});

function Icon(props) {
  return (
    <svg
      xmlns={"http://www.w3.org/2000/svg"}
      fill={"#000000"}
      width={"1em"}
      height={"1em"}
      viewBox={"-5.5 0 32 32"}
      version={"1.1"}
      aria-hidden={"true"}
      focusable={"false"}
      {...props}
    >
      <title>{"external"}</title>
      <path
        className="fill-current"
        d={
          "M15.656 8.5l-10.438 10.5 2.188 2.219 10.469-10.469 1.938 1.906c0.531 0.531 1 0.375 1-0.438v-5.656c0-0.5-0.438-0.969-0.969-0.969h-5.656c-0.813 0-1 0.469-0.469 1zM16.813 23.031v-7.094h2.375v7.906c0 1.406-1.156 2.563-2.563 2.563h-14.063c-1.406 0-2.563-1.156-2.563-2.563v-14.094c0-1.406 1.156-2.563 2.563-2.531h8.656v2.375h-7.844c-0.5 0-0.969 0.469-0.969 0.969v12.469c0 0.5 0.469 0.969 0.969 0.969h12.469c0.5 0 0.969-0.469 0.969-0.969z"
        }
      />
    </svg>
  );
}

export function RecommendationModal({
  isOpen,
  onClose,
  recommendation,
  className,
}: {
  isOpen: boolean;
  onClose: () => void;
  recommendation: RecommendationEntry;
  className?: string;
}) {
  const {
    animeId,
    genres,
    title,
    titleEnglish,
    imageUrl,
    synopsis,
    averageScore,
    popularity,
    episodeCount,
    status,
    startDate,
    explain,
  } = recommendation;

  const panelRef = useRef<HTMLDivElement>(null);
  const [isRendered, setIsRendered] = useState(isOpen);

  useEffect(() => {
    if (isOpen) {
      document.documentElement.style.scrollbarGutter = "stable";
      document.documentElement.style.overflowY = "hidden";
    }

    return () => {
      document.documentElement.style.scrollbarGutter = "stable";
      document.documentElement.style.overflowY = "auto";
    };
  }, [isOpen]);

  // mount as soon as it opens, unmount only after the panel has exited
  if (isOpen && !isRendered) setIsRendered(true);
  if (!isOpen && !isRendered) return null;

  const yearAiring = startDate ? new Date(startDate).getFullYear() : null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      onClick={onClose}
      className={cn(
        nunito.className,
        "fixed inset-0 z-50 flex items-center justify-center p-4 transition-colors duration-300",
        isOpen ? "backdrop-blur-xs" : "bg-black/0 pointer-events-none",
      )}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className={cn("relative flex w-full max-w-6xl", className)}
      >
        <div className="relative isolate flex flex-row items-center">
          {imageUrl && (
            <div className="shrink-0 h-68.75 w-47.5">
              {isOpen && (
                <ViewTransition
                  name={`recommendation-${animeId}`}
                  default="morph"
                >
                  <div className="size-full rounded-lg overflow-hidden shadow-xl border border-slate-200">
                    <Image
                      src={imageUrl}
                      alt={titleEnglish || title}
                      width={190}
                      height={275}
                      className="w-full h-full"
                    />
                  </div>
                </ViewTransition>
              )}
            </div>
          )}

          <CSSTransition
            in={isOpen}
            nodeRef={panelRef}
            timeout={300}
            classNames="slide"
            appear
            onExited={() => setIsRendered(false)}
          >
            <div
              ref={panelRef}
              className="-ml-20 pl-20 -z-1 relative overflow-hidden rounded-xl border border-slate-200 bg-white p-6 shadow-2xl sm:min-h-80"
            >
              {imageUrl && (
                <div
                  className="absolute left-0 top-0 -z-1 h-full w-full grayscale-50 blur-[3px] bg-size-[40%_100%] bg-no-repeat before:absolute before:left-0 before:top-0 before:h-full before:w-[40%] before:bg-linear-to-r before:from-transparent before:to-white"
                  style={{ backgroundImage: `url(${imageUrl})` }}
                >
                  <div className="w-full h-full bg-ease-to-l-[1,0,1,0.7] from-white to-transparent" />
                </div>
              )}

              <div className="ml-6 flex flex-col overflow-hidden text-left gap-y-3">
                <div className="">
                  <Link
                    href={`https://myanimelist.net/anime/${animeId}`}
                    target="_blank"
                    className="flex items-center text-xl font-bold text-slate-800 hover:underline hover:text-[#2e51a2]"
                  >
                    <Icon className="mr-1" />
                    {title}
                  </Link>

                  {titleEnglish && (
                    <p className="text-sm text-slate-500">{titleEnglish}</p>
                  )}
                </div>

                <div className="flex items-center flex-row gap-x-2 text-sm">
                  {yearAiring && <p>{yearAiring}</p>}
                  <p>⸱</p>
                  <p>{averageScore} Avg. Score</p>
                  <p>⸱</p>
                  <p>#{popularity} Popular</p>
                  <p>⸱</p>
                  <p>{status}</p>
                  <p>⸱</p>
                  <p>{episodeCount} Episode(s)</p>
                </div>

                <div className="flex flex-wrap items-start gap-1.5">
                  {genres.map((genre, id) => (
                    <p
                      key={id}
                      className="py-1 px-2 font-semibold text-xs bg-white rounded-full text-slate-800 border border-slate-200"
                    >
                      {genre}
                    </p>
                  ))}
                </div>

                <div>
                  <p className="font-semibold">Synopsis:</p>
                  <p className="mt-1 max-h-48 overflow-y-auto text-sm text-slate-700">
                    {synopsis}
                  </p>
                </div>

                {explain && (
                  <div>
                    <p className="font-semibold">
                      Based on anime you&apos;ve liked:
                    </p>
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
                )}
              </div>
            </div>
          </CSSTransition>
        </div>
      </div>
    </div>
  );
}
