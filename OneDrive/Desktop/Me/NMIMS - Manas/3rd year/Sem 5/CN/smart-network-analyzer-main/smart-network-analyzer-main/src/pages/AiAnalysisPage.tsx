
import React, { useEffect, useState, useRef } from 'react';
// API base: prefer Vite env var VITE_API_BASE else default to hostname:8000
const VITE_API_BASE: string | undefined = (import.meta as any)?.env?.VITE_API_BASE;
const API_BASE = VITE_API_BASE || `http://${window.location.hostname}:8000`;
import { useNetworkAISuggestions } from '../hooks/useNetworkAISuggestions';
import { NetworkChart } from '../components/NetworkChart';

// This page now expects metrics and history to be passed as props, or you can connect to a global state/store
const defaultMetrics = {
  latency: 120,
  bandwidth: 8,
  packetLoss: 2.5,
  jitter: 15,
  history: []
};

const AiAnalysisPage: React.FC<{ metrics?: any; history?: any[] }> = ({ metrics = defaultMetrics, history = [] }) => {
  // suggestions should reflect live metrics, so initialize it after live state below
  const [chat, setChat] = useState<{ sender: 'user' | 'bot'; text: string }[]>([]);
  const [input, setInput] = useState('');
  const [chatLoading, setChatLoading] = useState(false);

  const formatMetrics = (m: typeof metrics) =>
    `Network Metrics:\n- Latency: ${m.latency} ms\n- Bandwidth: ${m.bandwidth} Mbps\n- Packet Loss: ${m.packetLoss}%\n- Jitter: ${m.jitter} ms`;

  const handleChat = async () => {
    if (!input.trim()) return;
    setChat(prev => [...prev, { sender: 'user', text: input }]);
    setChatLoading(true);
    try {
  const apiUrl = `${API_BASE}/chat`;
      const res = await fetch(apiUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ question: input, context: formatMetrics(metrics) + '\n' + suggestions.map(s => s.suggestion).join('\n') })
      });
      const data = await res.json();
      setChat(prev => [...prev, { sender: 'bot', text: data.answer }]);
    } catch (e) {
      setChat(prev => [...prev, { sender: 'bot', text: 'AI backend error.' }]);
    }
    setInput('');
    setChatLoading(false);
  };

  // --- Anomaly detection, root cause, recommendations, health summary ---

  // live metrics state (initialized from props) and local history
  const [currentMetrics, setCurrentMetrics] = useState(() => ({
    latency: metrics.latency ?? defaultMetrics.latency,
    bandwidth: metrics.bandwidth ?? defaultMetrics.bandwidth,
    packetLoss: metrics.packetLoss ?? defaultMetrics.packetLoss,
    jitter: metrics.jitter ?? defaultMetrics.jitter,
  }));
  const [localHistory, setLocalHistory] = useState<any[]>(history ?? []);
  // now use the live metrics and history for AI suggestions
  const { suggestions, loading, error, sendFeedback } = useNetworkAISuggestions({
    latency: currentMetrics.latency,
    bandwidth: currentMetrics.bandwidth,
    packetLoss: currentMetrics.packetLoss,
    jitter: currentMetrics.jitter,
    history: localHistory
  });

  // --- Trend-based anomaly detection and severity scoring (use live state) ---
  const getTrend = (arr, key) => {
    if (!arr || arr.length < 2) return 'stable';
    const last = arr[arr.length - 1][key];
    const prev = arr[arr.length - 2][key];
    if (last > prev * 1.2) return 'spike';
    if (last < prev * 0.8) return 'drop';
    return 'stable';
  };
  const getAnomalies = () => {
    const anomalies = [];
    // Trend-based
    if (localHistory.length > 1) {
      if (getTrend(localHistory, 'latency') === 'spike') anomalies.push({ msg: 'Sudden spike in latency', severity: 'critical' });
      if (getTrend(localHistory, 'packetLoss') === 'spike') anomalies.push({ msg: 'Sudden spike in packet loss', severity: 'critical' });
      if (getTrend(localHistory, 'bandwidth') === 'drop') anomalies.push({ msg: 'Sudden drop in bandwidth', severity: 'warning' });
      if (getTrend(localHistory, 'jitter') === 'spike') anomalies.push({ msg: 'Sudden spike in jitter', severity: 'warning' });
    }
    // Static thresholds
    if (currentMetrics.latency > 100) anomalies.push({ msg: 'High latency detected', severity: 'warning' });
    if (currentMetrics.packetLoss > 1) anomalies.push({ msg: 'Packet loss above normal', severity: 'warning' });
    if ((currentMetrics.bandwidth ?? 0) < 10) anomalies.push({ msg: 'Low bandwidth detected', severity: 'info' });
    if (currentMetrics.jitter > 10) anomalies.push({ msg: 'High jitter detected', severity: 'info' });
    return anomalies;
  };
  const getRootCauses = () => {
    const causes = [];
    if (currentMetrics.latency > 100) causes.push('Possible congestion or long network path');
    if (currentMetrics.packetLoss > 1) causes.push('Unstable connection or hardware issues');
    if ((currentMetrics.bandwidth ?? 0) < 10) causes.push('ISP throttling or high usage');
    if (currentMetrics.jitter > 10) causes.push('Network instability or interference');
    return causes;
  };
  const getRecommendations = () => {
    const recs = [];
    if (currentMetrics.latency > 100) recs.push('Check for bandwidth-heavy apps, restart router, or use wired connection');
    if (currentMetrics.packetLoss > 1) recs.push('Inspect cables, update drivers, or contact ISP');
    if ((currentMetrics.bandwidth ?? 0) < 10) recs.push('Limit device usage or upgrade your plan');
    if (currentMetrics.jitter > 10) recs.push('Reduce WiFi interference, use 5GHz, or move closer to router');
    if (recs.length === 0) recs.push('Your network is healthy!');
    return recs;
  };
  // Improved health score: weighted, granular, and more realistic
  const getHealthScore = () => {
    let score = 100;
    // Latency: 0-100ms (best), 100-200ms (warning), >200ms (critical)
    if (currentMetrics.latency > 200) score -= 30;
    else if (currentMetrics.latency > 100) score -= 15;
    else score += 5;

    // Packet Loss: 0-1% (best), 1-3% (warning), >3% (critical)
    if (currentMetrics.packetLoss > 3) score -= 30;
    else if (currentMetrics.packetLoss > 1) score -= 15;
    else score += 5;

    // Bandwidth: >50 Mbps (best), 10-50 Mbps (warning), <10 Mbps (critical)
    if ((currentMetrics.bandwidth ?? 0) < 10) score -= 30;
    else if ((currentMetrics.bandwidth ?? 0) < 50) score -= 10;
    else score += 5;

    // Jitter: 0-5ms (best), 5-15ms (warning), >15ms (critical)
    if (currentMetrics.jitter > 15) score -= 20;
    else if (currentMetrics.jitter > 5) score -= 10;
    else score += 5;

    // Trend-based penalty
    if (localHistory.length > 1) {
      if (getTrend(localHistory, 'latency') === 'spike') score -= 5;
      if (getTrend(localHistory, 'packetLoss') === 'spike') score -= 5;
      if (getTrend(localHistory, 'bandwidth') === 'drop') score -= 5;
      if (getTrend(localHistory, 'jitter') === 'spike') score -= 5;
    }

    // Clamp score between 0 and 100
    return Math.max(0, Math.min(100, score));
  };
  const healthScore = getHealthScore();

  // Poll backend /realmetrics for live metric updates and update local history
  useEffect(() => {
    let mounted = true;
    const poll = async () => {
      try {
  const res = await fetch(`${API_BASE}/realmetrics`);
        if (!res.ok) return;
        const data = await res.json();
        if (!mounted) return;
        const next = {
          latency: data.latency ?? currentMetrics.latency,
          bandwidth: data.bandwidth ?? currentMetrics.bandwidth,
          packetLoss: data.packetLoss ?? currentMetrics.packetLoss,
          jitter: data.jitter ?? currentMetrics.jitter,
        };
        setCurrentMetrics(next);
        setLocalHistory(prev => [...prev, next].slice(-50));
      } catch (e) {
        // ignore poll errors
      }
    };
    // initial poll
    poll();
    const id = setInterval(poll, 5000);
    return () => { mounted = false; clearInterval(id); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Local deterministic analyzer fallback — mirrors backend /analyze behaviour roughly
  const computeLocalAnalysis = (m: typeof metrics, hist: any[] = []) => {
    // per-metric scoring (0-100)
    const scoreLatency = (() => {
      const v = m.latency;
      if (v <= 50) return 100;
      if (v <= 100) return 80;
      if (v <= 200) return 50;
      if (v <= 500) return 20;
      return 5;
    })();

    const scoreBandwidth = (() => {
      const v = m.bandwidth ?? (m.bandwidthDown ?? 0);
      if (v >= 50) return 100;
      if (v >= 10) return 70;
      if (v >= 5) return 40;
      if (v > 0) return 15;
      return 5;
    })();

    const scorePacketLoss = (() => {
      const v = m.packetLoss;
      if (v <= 0.2) return 100;
      if (v <= 1) return 80;
      if (v <= 3) return 50;
      return 10;
    })();

    const scoreJitter = (() => {
      const v = m.jitter;
      if (v <= 5) return 100;
      if (v <= 15) return 75;
      if (v <= 30) return 40;
      return 10;
    })();

    const weights = { latency: 0.3, bandwidth: 0.3, packetLoss: 0.25, jitter: 0.15 };
    const weighted = Math.round(
      scoreLatency * weights.latency +
      scoreBandwidth * weights.bandwidth +
      scorePacketLoss * weights.packetLoss +
      scoreJitter * weights.jitter
    );

    const label = weighted >= 80 ? 'Excellent' : weighted >= 60 ? 'Good' : 'Needs Attention';

    const anomalies = getAnomalies();
    const root_causes = getRootCauses();
    const recommendations = getRecommendations();

    const summaryParts = [];
    summaryParts.push(`Network score ${weighted}/100.`);
    if (label) summaryParts.push(label + '.');
    if (anomalies.length > 0) summaryParts.push('Issues: ' + anomalies.slice(0, 2).map(a => a.msg).join('; ') + '.');
    else summaryParts.push('No major anomalies detected.');

    const summary = summaryParts.join(' ');

    return {
      score: weighted,
      label,
      breakdown: { latency: scoreLatency, bandwidth: scoreBandwidth, packetLoss: scorePacketLoss, jitter: scoreJitter },
      summary,
      anomalies: anomalies.map(a => a.msg),
      root_causes,
      recommendations
    };
  };

  // --- AI-powered summary ---
  const [aiAnalysis, setAiAnalysis] = useState<null | {
    score: number;
    label?: string;
    breakdown?: Record<string, number>;
    summary?: string;
    anomalies?: string[];
    root_causes?: string[];
    recommendations?: string[];
    // optional pointwise fields provided by backend
    summaryPoints?: string[];
    anomalies_points?: string[];
    root_causes_points?: string[];
    recommendations_points?: string[];
  }>(null);
  const [showFullBackend, setShowFullBackend] = useState(false);

  useEffect(() => {
    const fetchAIAnalysis = async () => {
      const apiUrl = `${API_BASE}/analyze`;
      // compute and show local analysis immediately based on passed metrics so UI is responsive
      try {
        const local = computeLocalAnalysis(currentMetrics, localHistory);
        setAiAnalysis(local as any);
      } catch (e) {
        // ignore
      }
      try {
        const res = await fetch(apiUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ latency: currentMetrics.latency, bandwidth: currentMetrics.bandwidth, packetLoss: currentMetrics.packetLoss, jitter: currentMetrics.jitter, history: localHistory })
        });
        if (!res.ok) return;
        const data = await res.json();
        if (data && typeof data.score === 'number') {
          const summaryPoints: string[] = data.summary_points && Array.isArray(data.summary_points)
            ? data.summary_points
            : (typeof data.summary === 'string' ? data.summary.split(/\.|\n|;|\u2022/).map((s: string) => s.trim()).filter((s: string) => s.length > 0).slice(0, 8) : []);
          const anomalies_points: string[] = data.anomalies_points && Array.isArray(data.anomalies_points)
            ? data.anomalies_points
            : (Array.isArray(data.anomalies) ? data.anomalies : []);
          const root_causes_points: string[] = data.root_causes_points && Array.isArray(data.root_causes_points)
            ? data.root_causes_points
            : (Array.isArray(data.root_causes) ? data.root_causes : []);
          const recommendations_points: string[] = data.recommendations_points && Array.isArray(data.recommendations_points)
            ? data.recommendations_points
            : (Array.isArray(data.recommendations) ? data.recommendations : []);

          setAiAnalysis({
            score: Math.max(0, Math.min(100, Math.round(data.score))),
            label: data.label,
            breakdown: data.breakdown,
            summary: data.summary,
            anomalies: data.anomalies,
            root_causes: data.root_causes,
            recommendations: data.recommendations,
            summaryPoints,
            anomalies_points,
            root_causes_points,
            recommendations_points
          });
          return;
        }
      } catch (e) {
        // ignore and fallback to local scoring
        // server not reachable; local analysis already set above
      }
    };
    fetchAIAnalysis();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentMetrics.latency, currentMetrics.bandwidth, currentMetrics.packetLoss, currentMetrics.jitter, localHistory.length]);

  // Run full analysis on-demand (button)
  const [runLoading, setRunLoading] = useState(false);
  const [runError, setRunError] = useState<string | null>(null);
  const runFullAnalysis = async () => {
    setRunError(null);
    setRunLoading(true);
    try {
  const res = await fetch(`${API_BASE}/analyze`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ latency: currentMetrics.latency, bandwidth: currentMetrics.bandwidth, packetLoss: currentMetrics.packetLoss, jitter: currentMetrics.jitter, history: localHistory })
      });
      if (!res.ok) throw new Error(`server ${res.status}`);
      const data = await res.json();
      // prefer structured fields, but derive bullet points from summary if needed
      const summaryPoints: string[] = data.summary_points && Array.isArray(data.summary_points)
        ? data.summary_points
        : (typeof data.summary === 'string' ? data.summary.split(/\.|\n|;|\u2022/).map((s: string) => s.trim()).filter((s: string) => s.length > 0).slice(0, 8) : []);
      setAiAnalysis({
        score: Math.max(0, Math.min(100, Math.round(data.score ?? data.score_raw ?? 0))),
        label: data.label,
        breakdown: data.breakdown,
        summary: data.summary,
        anomalies: data.anomalies,
        root_causes: data.root_causes,
        recommendations: data.recommendations,
        // attach summary points so UI can render pointwise bullets
        summaryPoints
      } as any);
    } catch (e: any) {
      setRunError(e?.message ?? 'Analysis failed');
    } finally {
      setRunLoading(false);
    }
  };

  // Export/share as text
  const exportRef = useRef<HTMLDivElement>(null);
  const handleExport = () => {
    if (!exportRef.current) return;
    const text = exportRef.current.innerText;
    const blob = new Blob([text], { type: 'text/plain' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'network-analysis.txt';
    a.click();
    URL.revokeObjectURL(url);
  };

  // Rubric fetch/display
  const [rubric, setRubric] = useState<any>(null);
  const [showRubric, setShowRubric] = useState(false);
  useEffect(() => {
    const fetchRubric = async () => {
      try {
  const res = await fetch(`${API_BASE}/rubric`);
        if (!res.ok) return;
        const data = await res.json();
        setRubric(data);
      } catch (e) {
        // ignore
      }
    };
    fetchRubric();
  }, []);

  return (
    <div className="min-h-screen bg-background flex flex-col w-full h-full">
      <div className="w-full px-0 py-6 flex flex-col flex-1">
        <div className="flex items-center justify-between mb-4 px-8">
          <button
            aria-label="Go back"
            onClick={() => window.history.back()}
            className="text-sm text-foreground/80 hover:text-foreground px-2 py-1 rounded"
          >
            ← Back
          </button>
          <h1 className="text-3xl font-bold text-foreground">AI Deep Network Analysis</h1>
        </div>
        <div className="flex flex-col md:flex-row gap-8 flex-1 px-8">
          <div className="flex-1 bg-card rounded-lg p-6 shadow" ref={exportRef}>
            <h3 className="font-semibold mb-2">Network Health Summary</h3>
            <div className="mb-2 flex items-center gap-4">
              <span className="text-2xl font-bold">{aiAnalysis?.score ?? healthScore}/100</span>
              <span className={((aiAnalysis?.score ?? healthScore) >= 80) ? 'text-green-500' : ((aiAnalysis?.score ?? healthScore) >= 60) ? 'text-yellow-500' : 'text-red-500'}>
                {aiAnalysis?.label ?? (healthScore >= 80 ? 'Excellent' : healthScore >= 60 ? 'Good' : 'Needs Attention')}
              </span>
            </div>
            <h4 className="font-semibold mt-4">Anomalies Detected</h4>
            <ul className="list-disc pl-5 mb-2">
              {getAnomalies().length === 0 ? <li>No anomalies detected</li> : getAnomalies().map((a, i) => (
                <li key={i} className={
                  a.severity === 'critical' ? 'text-red-600' :
                  a.severity === 'warning' ? 'text-yellow-600' :
                  'text-blue-600'
                }>
                  {a.msg} {a.severity === 'critical' && '❗'}{a.severity === 'warning' && '⚠️'}{a.severity === 'info' && 'ℹ️'}
                </li>
              ))}
            </ul>
            <div className="flex items-center justify-between">
              <h4 className="font-semibold mt-4">AI-Powered Summary</h4>
              <div className="flex items-center gap-2">
                <button
                  className="text-sm text-foreground/80 hover:underline"
                  onClick={runFullAnalysis}
                  disabled={runLoading}
                >
                  {runLoading ? 'Running analysis...' : 'Run full analysis'}
                </button>
              </div>
            </div>
              <div className="mb-4 p-3 bg-muted rounded text-foreground min-h-[48px]">
              {runError && <div className="text-red-500 mb-2">{runError}</div>}
              {aiAnalysis?.summaryPoints ? (
                <ul className="list-disc pl-6">
                  {(aiAnalysis as any).summaryPoints.map((s: string, i: number) => <li key={i}>{s}</li>)}
                </ul>
              ) : (
                <div>{aiAnalysis?.summary ?? 'AI summary unavailable.'}</div>
              )}
            </div>
            <div className="mt-2">
              <button
                className="text-sm text-foreground/80 hover:underline"
                onClick={() => setShowFullBackend(s => !s)}
              >
                {showFullBackend ? 'Hide full backend answer' : 'Show full backend answer'}
              </button>
            </div>
            {showFullBackend && aiAnalysis && (
              <div className="mt-4 p-3 bg-muted rounded">
                <h5 className="font-medium mb-2">Full AI backend answer</h5>
                <div className="mb-3">
                  <div className="font-medium">Summary</div>
                  { (aiAnalysis.summaryPoints && aiAnalysis.summaryPoints.length > 0) ? (
                    <ul className="list-disc pl-6 mt-1">{aiAnalysis.summaryPoints.map((p,i) => <li key={i}>{p}</li>)}</ul>
                  ) : (
                    <div className="text-sm mt-1">{aiAnalysis.summary ?? 'No summary available'}</div>
                  ) }
                </div>
                <div className="mb-3">
                  <div className="font-medium">Anomalies</div>
                  { (aiAnalysis.anomalies_points && aiAnalysis.anomalies_points.length > 0) ? (
                    <ul className="list-disc pl-6 mt-1">{aiAnalysis.anomalies_points.map((p,i) => <li key={i}>{p}</li>)}</ul>
                  ) : (
                    <ul className="list-disc pl-6 mt-1">{(aiAnalysis.anomalies && aiAnalysis.anomalies.length > 0) ? aiAnalysis.anomalies.map((p,i) => <li key={i}>{p}</li>) : <li>No anomalies listed</li>}</ul>
                  ) }
                </div>
                <div className="mb-3">
                  <div className="font-medium">Root Causes</div>
                  { (aiAnalysis.root_causes_points && aiAnalysis.root_causes_points.length > 0) ? (
                    <ul className="list-disc pl-6 mt-1">{aiAnalysis.root_causes_points.map((p,i) => <li key={i}>{p}</li>)}</ul>
                  ) : (
                    <ul className="list-disc pl-6 mt-1">{(aiAnalysis.root_causes && aiAnalysis.root_causes.length > 0) ? aiAnalysis.root_causes.map((p,i) => <li key={i}>{p}</li>) : <li>No root causes listed</li>}</ul>
                  ) }
                </div>
                <div className="mb-3">
                  <div className="font-medium">Recommendations</div>
                  { (aiAnalysis.recommendations_points && aiAnalysis.recommendations_points.length > 0) ? (
                    <ul className="list-disc pl-6 mt-1">{aiAnalysis.recommendations_points.map((p,i) => <li key={i}>{p}</li>)}</ul>
                  ) : (
                    <ul className="list-disc pl-6 mt-1">{(aiAnalysis.recommendations && aiAnalysis.recommendations.length > 0) ? aiAnalysis.recommendations.map((p,i) => <li key={i}>{p}</li>) : <li>No recommendations listed</li>}</ul>
                  ) }
                </div>
              </div>
            )}
            <h4 className="font-semibold mt-4">Root Cause Analysis</h4>
            <ul className="list-disc pl-5 mb-2">
              {(aiAnalysis?.root_causes && aiAnalysis.root_causes.length > 0) ? aiAnalysis.root_causes.map((c, i) => <li key={i}>{c}</li>) : (getRootCauses().length === 0 ? <li>No issues found</li> : getRootCauses().map((c, i) => <li key={i}>{c}</li>))}
            </ul>
            <h4 className="font-semibold mt-4">Actionable Recommendations</h4>
            <ul className="list-disc pl-5 mb-2">
              {(aiAnalysis?.recommendations && aiAnalysis.recommendations.length > 0) ? aiAnalysis.recommendations.map((r, i) => <li key={i}>{r}</li>) : getRecommendations().map((r, i) => <li key={i}>{r}</li>)}
            </ul>
            <h4 className="font-semibold mt-4">Current AI Suggestions</h4>
            {loading && <div className="text-muted-foreground mb-2">Analyzing network...</div>}
            {error && <div className="text-red-500 mb-2">{error}</div>}
            <ul className="list-disc pl-5 space-y-2 mb-4">
              {suggestions.map((s, idx) => (
                <li key={idx} className="flex items-center gap-2">
                  <span>{s.suggestion}</span>
                  {s.feedback === true && <span className="text-green-500 text-xs ml-2">Thank you for your feedback!</span>}
                  {s.feedback === false && <span className="text-red-500 text-xs ml-2">Thank you for your feedback!</span>}
                  {s.feedback == null && (
                    <span className="ml-2 flex gap-1">
                      <button className="text-green-600 hover:underline text-xs" onClick={e => { e.stopPropagation(); sendFeedback(s.suggestion, true); }}>👍</button>
                      <button className="text-red-600 hover:underline text-xs" onClick={e => { e.stopPropagation(); sendFeedback(s.suggestion, false); }}>👎</button>
                    </span>
                  )}
                </li>
              ))}
            </ul>
            <div className="mt-6">
              <h4 className="font-semibold mb-2">Network Metric Trends</h4>
              {/* Convert currentMetrics/localHistory into the shape NetworkChart expects */}
              {(() => {
                const last = localHistory.length ? localHistory[localHistory.length - 1] : currentMetrics;
                const prev = localHistory.length > 1 ? localHistory[localHistory.length - 2] : last;
                const trendFor = (key: string) => {
                  try {
                    const l = last?.[key] ?? 0;
                    const p = prev?.[key] ?? l;
                    if (l > p * 1.2) return 'spike';
                    if (l < p * 0.8) return 'drop';
                    return 'stable';
                  } catch { return 'stable'; }
                };
                const chartMetrics = {
                  latency: { value: currentMetrics.latency, status: currentMetrics.latency > 100 ? 'bad' : 'ok', trend: trendFor('latency') },
                  bandwidth: { down: currentMetrics.bandwidth ?? 0, up: 0, status: (currentMetrics.bandwidth ?? 0) < 10 ? 'low' : 'ok', trend: trendFor('bandwidth') },
                  packetLoss: { value: currentMetrics.packetLoss, status: currentMetrics.packetLoss > 1 ? 'bad' : 'ok', trend: trendFor('packetLoss') },
                  jitter: { value: currentMetrics.jitter, status: currentMetrics.jitter > 10 ? 'bad' : 'ok', trend: trendFor('jitter') }
                };
                return <NetworkChart metrics={chartMetrics} />
              })()}
              {aiAnalysis?.breakdown && (
                <div className="mt-4">
                  <h5 className="font-medium mb-2">AI Score Breakdown</h5>
                  <div className="grid grid-cols-2 gap-2">
                    {['latency','bandwidth','packetLoss','jitter'].map((k) => (
                      <div key={k} className="p-2 bg-muted rounded">
                        <div className="text-sm font-medium">{k}</div>
                        <div className="text-lg font-bold">{aiAnalysis.breakdown?.[k] ?? '—'}/100</div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
            <button className="mt-6 bg-primary text-white px-4 py-2 rounded hover:bg-primary/90" onClick={handleExport}>
              Export Analysis
            </button>
            <button className="ml-3 mt-6 bg-secondary text-white px-4 py-2 rounded hover:bg-secondary/90" onClick={() => {
              if (!aiAnalysis) return;
              const blob = new Blob([JSON.stringify(aiAnalysis, null, 2)], { type: 'application/json' });
              const url = URL.createObjectURL(blob);
              const a = document.createElement('a');
              a.href = url;
              a.download = 'ai-analysis.json';
              a.click();
              URL.revokeObjectURL(url);
            }}>
              Export JSON
            </button>
            <div className="mt-4">
              <button className="text-sm text-foreground/80 hover:underline" onClick={() => setShowRubric(s => !s)}>
                {showRubric ? 'Hide scoring rubric' : 'How the score is computed'}
              </button>
              {showRubric && (
                <div className="mt-2 p-3 bg-muted rounded text-sm">
                  {rubric ? (
                    <div className="space-y-2">
                      <div className="font-medium">Weights</div>
                      <div className="text-xs">Latency: {rubric.weights?.latency}</div>
                      <div className="text-xs">Bandwidth: {rubric.weights?.bandwidth}</div>
                      <div className="text-xs">Packet Loss: {rubric.weights?.packetLoss}</div>
                      <div className="text-xs">Jitter: {rubric.weights?.jitter}</div>
                      <div className="font-medium mt-2">Rules (summary)</div>
                      {Object.entries(rubric).filter(([k]) => k !== 'weights').map(([k, v]: any) => (
                        <div key={k} className="text-xs">
                          <strong>{k}:</strong> {Array.isArray(v) ? v.map((r: any) => `${r.op ?? ''} ${r.threshold ?? ''} => ${r.score}`).join(' ; ') : String(v)}
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div className="text-xs">Rubric unavailable.</div>
                  )}
                </div>
              )}
            </div>
          </div>
          {/* Chatbot removed from AI Analysis page. Only analysis is shown here. */}
        </div>
      </div>
    </div>
  );
};

export default AiAnalysisPage;
