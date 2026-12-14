import { ViewTransition, useState, useEffect, useRef } from "react";
import Image from "next/image";
import { RecommendationEntry } from "@ani-rec-ai/types";
import { cn } from "@/lib/utils";
import { CSSTransition } from "react-transition-group";
import { Nunito } from "next/font/google";
import BasedOnList from "@/components/recommendation/RecommendationDetails/BasedOnList";
import DetailsBody from "./DetailsBody";

const nunito = Nunito({
  subsets: ["latin"],
});

export default function RecommendationDetails({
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
  const { animeId, title, titleEnglish, imageUrl, explain } = recommendation;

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
                <DetailsBody {...recommendation} />

                {explain && <BasedOnList explain={explain} />}
              </div>
            </div>
          </CSSTransition>
        </div>
      </div>
    </div>
  );
}
