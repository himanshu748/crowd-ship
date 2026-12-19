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
    shipping_at?: string | null;
  }[];
  recent: (RoomState["queue"][number] & {
    ship_live_seconds?: number | null;
  })[];
  versions: {
    n: number;
    status: string;
    feature_id: string | null;
    feature_title: string | null;
    feature_created_at: string | null;
    created_at: string;
    promoted_at?: string | null;
    ship_live_seconds?: number | null;
  }[];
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
  viewers: number;
  nexus_configured: boolean;
  circuit?: {
    open: boolean;
    open_until: string | null;
    consecutive_failures: number;
  };
};

type StateEventData = {
  type?: string;
  changes?: Partial<RoomState>;
  full?: boolean;
};

/**
 * Live room state: Server-Sent Events first (GET /events), falling back to
 * 1.5 s polling of GET /state if SSE fails or is unavailable. When `voterId`
 * is given, the connection doubles as a presence heartbeat so the stage can
 * count who is watching.
 */
export function useRoomState(code: string, voterId?: string | null) {
  const [state, setState] = useState<RoomState | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    const query = voterId ? `?voter=${encodeURIComponent(voterId)}` : "";

    let source: EventSource | null = null;
    let pollTimer: number | null = null;
    let polling = false;
    let sseOpened = false;
    let sseFailures = 0;

    const applyChanges = (changes: Partial<RoomState>, full: boolean) => {
      if (!alive) return;
      setState((prev) => {
        if (full || !prev) return changes as RoomState;
        return { ...prev, ...changes };
      });
      setError(null);
    };

    const stopSse = () => {
      if (source) {
        source.close();
        source = null;
      }
    };

    const startPolling = () => {
      if (polling || !alive) return;
      polling = true;
      stopSse();

      async function poll() {
        try {
          const res = await fetch(
            `/api/rooms/${encodeURIComponent(code)}/state${query}`,
            { cache: "no-store" },
          );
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

      void poll();
      pollTimer = window.setInterval(() => void poll(), 1500);
    };

    const startSse = () => {
      if (typeof EventSource === "undefined") {
        startPolling();
        return;
      }
      try {
        source = new EventSource(
          `/api/rooms/${encodeURIComponent(code)}/events${query}`,
        );
      } catch {
        startPolling();
        return;
      }

      source.addEventListener("state", (event) => {
        sseOpened = true;
        sseFailures = 0;
        try {
          const data = JSON.parse(
            (event as MessageEvent).data,
          ) as StateEventData;
          if (data?.changes && typeof data.changes === "object") {
            applyChanges(data.changes, Boolean(data.full));
          }
        } catch {
          // Ignore a malformed frame; the stream continues.
        }
      });

      source.onopen = () => {
        sseOpened = true;
        sseFailures = 0;
      };

      source.onerror = () => {
        if (!alive) return;
        sseFailures += 1;
        // The server closes the stream cleanly after ~55 s and EventSource
        // reconnects with Last-Event-ID. Only fall back to polling when SSE
        // never opened or keeps failing.
        if (!sseOpened || sseFailures >= 2) {
          startPolling();
        }
      };
    };

    startSse();

    return () => {
      alive = false;
      stopSse();
      if (pollTimer != null) window.clearInterval(pollTimer);
    };
  }, [code, voterId]);

  return { state, error };
}
