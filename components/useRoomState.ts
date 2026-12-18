"use client";

import { useEffect, useState } from "react";

export type RoomState = {
  room: {
    code: string;
    title: string;
    seed: string;
    auto_ship: boolean;
    live_version: number;
    created_at: string;
  };
  live: { n: number; html: string };
  queue: {
    id: string;
    title: string;
    raw_text: string;
    author: string | null;
    status: string;
    votes: number;
    reason: string | null;
    version_n: number | null;
    created_at: string;
  }[];
  recent: RoomState["queue"];
  versions: { n: number; status: string; feature_title: string | null }[];
  turns: {
    id: string;
    version_n: number | null;
    feature_id: string | null;
    kind: string;
    model: string | null;
    latency_ms: number | null;
    output_tokens: number | null;
    tps: number | string | null;
    ok: boolean;
    created_at: string;
  }[];
};

export function useRoomState(code: string) {
  const [state, setState] = useState<RoomState | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    async function poll() {
      try {
        const res = await fetch(`/api/rooms/${encodeURIComponent(code)}/state`, {
          cache: "no-store",
        });
        if (!res.ok) {
          const body = await res.json().catch(() => ({}));
          if (alive) setError(body.error ?? `Error ${res.status}`);
          return;
        }
        const data = (await res.json()) as RoomState;
        if (alive) {
          setState(data);
          setError(null);
        }
      } catch {
        if (alive) setError("Connection lost");
      }
    }
    poll();
    const id = setInterval(poll, 1500);
    return () => {
      alive = false;
      clearInterval(id);
    };
  }, [code]);

  return { state, error };
}
