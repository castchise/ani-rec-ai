"use client";

import { useRouter } from "next/navigation";
import { SubmitEvent, use, useState } from "react";

interface Props {
  params: Promise<{ username: string }>;
}

export default function RecommendationRequirementsPage({ params }: Props) {
  const { username } = use(params);

  const router = useRouter();

  const [animeId, setAnimeId] = useState("");

  const handleSubmit = (e: SubmitEvent<HTMLFormElement>) => {
    e.preventDefault();

    router.push(`/recommendations/${username}/requirements/${animeId}`);
  };

  return (
    <main className="min-h-screen  flex flex-col items-center justify-center p-6">
      <h1 className="text-black text-2xl font-bold">
        Recommendation Requirements
      </h1>
      <form className="mt-5 flex flex-col" onSubmit={handleSubmit}>
        <input
          autoFocus
          type="text"
          name="animeId"
          id="animeId"
          className="border-b-2 outline-0"
          value={animeId}
          onChange={(e) => setAnimeId(e.target.value)}
        />
        <button type="submit" className="mt-1">
          Submit
        </button>
      </form>
    </main>
  );
}
