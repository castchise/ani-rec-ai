import { RecommendationEntry } from "@ani-rec-ai/types";
import React from "react";

interface MetadataInfoProps {
  meta: Partial<RecommendationEntry>;
}

export default function MetadataInfo({ meta }: MetadataInfoProps) {
  const renderValues: (string | number | null)[] = [
    meta?.startDate ? new Date(meta.startDate).getFullYear() : null,
    meta?.averageScore ? `${meta.averageScore} Avg. Score` : null,
    meta?.popularity ? `#${meta.popularity} Popular` : null,
    meta?.status ? meta.status : null,
    meta?.episodeCount ? `${meta.episodeCount} Episodes` : null,
  ].filter((value) => value);

  return (
    <ul className="flex items-center flex-row gap-x-2 text-sm">
      {renderValues.map((renderValue, id) => {
        if (id === renderValues.length - 1) {
          return <li key={id}>{renderValue}</li>;
        }

        return (
          <li key={id} className="flex items-center">
            {renderValue}
            <p className="ml-2">⸱</p>
          </li>
        );
      })}
    </ul>
  );
}
