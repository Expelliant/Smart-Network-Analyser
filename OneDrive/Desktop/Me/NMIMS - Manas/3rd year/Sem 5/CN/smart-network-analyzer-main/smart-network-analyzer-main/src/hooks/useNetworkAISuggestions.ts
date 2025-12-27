import { useEffect, useState } from "react";

export interface NetworkMetrics {
  latency: number;
  bandwidth: number;
  packetLoss: number;
  jitter: number;
  history?: Array<{latency: number; bandwidth: number; packetLoss: number; jitter: number; timestamp: number}>;
}

export interface AISuggestion {
  suggestion: string;
  feedback?: boolean | null;
}

export function useNetworkAISuggestions(metrics: NetworkMetrics) {
  const [suggestions, setSuggestions] = useState<AISuggestion[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // API base: prefer Vite env var VITE_API_BASE else default to hostname:8000
  const VITE_API_BASE: string | undefined = (import.meta as any)?.env?.VITE_API_BASE;
  const API_BASE = VITE_API_BASE || `http://${window.location.hostname}:8000`;

  useEffect(() => {
    setLoading(true);
    setError(null);
  fetch(`${API_BASE}/analyze`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(metrics)
    })
      .then(async res => {
        if (!res.ok) throw new Error('Network error');
        const data = await res.json();
        // Support both string and object suggestions from backend
        let suggestions: { suggestion: string; feedback: null }[] = [];
        if (Array.isArray(data.suggestions)) {
          suggestions = data.suggestions.map((s: any) =>
            typeof s === 'string' ? { suggestion: s, feedback: null } : { suggestion: s.suggestion || String(s), feedback: null }
          );
        }
        setSuggestions(suggestions);
        setLoading(false);
        setError(null);
      })
      .catch(e => {
        setError("AI analysis failed");
        setSuggestions([]);
        setLoading(false);
      });
  }, [metrics.latency, metrics.bandwidth, metrics.packetLoss, metrics.jitter]);

  const sendFeedback = (suggestion: string, helpful: boolean) => {
  fetch(`${API_BASE}/feedback`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ suggestion, helpful })
    });
    setSuggestions(prev => prev.map(s => s.suggestion === suggestion ? { ...s, feedback: helpful } : s));
  };

  return { suggestions, loading, error, sendFeedback };
}
