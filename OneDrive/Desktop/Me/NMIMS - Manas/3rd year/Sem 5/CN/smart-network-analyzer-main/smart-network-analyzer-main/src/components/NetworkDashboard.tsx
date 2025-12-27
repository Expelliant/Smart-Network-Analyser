import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { useNetworkAISuggestions } from '../hooks/useNetworkAISuggestions';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { MetricCard } from './MetricCard';
import { NetworkChart } from './NetworkChart';
import { SystemResourcesPanel } from './SystemResourcesPanel';
import { AlertsPanel } from './AlertsPanel';
import { Activity, Wifi, Zap, HardDrive } from 'lucide-react';
import Chatbot from './Chatbot';

type MetricStatus = 'excellent' | 'good' | 'warning' | 'critical';
type MetricTrend = 'up' | 'down' | 'stable';

interface NetworkMetrics {
  latency: { value: number; status: MetricStatus; trend: MetricTrend };
  bandwidth: { down: number; up: number; status: MetricStatus; trend: MetricTrend };
  packetLoss: { value: number; status: MetricStatus; trend: MetricTrend };
  jitter: { value: number; status: MetricStatus; trend: MetricTrend };
}

export const NetworkDashboard = () => {
  // API base: prefer Vite env var VITE_API_BASE else default to hostname:8000
  const VITE_API_BASE: string | undefined = (import.meta as any)?.env?.VITE_API_BASE;
  const API_BASE = VITE_API_BASE || `http://${window.location.hostname}:8000`;
  const [metrics, setMetrics] = useState<NetworkMetrics>({
    latency: { value: 0, status: 'excellent', trend: 'stable' },
    bandwidth: { down: 0, up: 0, status: 'good', trend: 'stable' },
    packetLoss: { value: 0, status: 'excellent', trend: 'stable' },
    jitter: { value: 0, status: 'excellent', trend: 'stable' }
  });
  // ...existing code...
  const navigate = useNavigate();
  const [systemResources, setSystemResources] = useState({
    cpu: { value: 34, status: 'good' },
    memory: { value: 68, status: 'warning' },
    disk: { value: 78, status: 'warning' },
    network: { value: 12, status: 'excellent' },
    uptime_seconds: 0,
    load_avg: null
  });

  // Poll system metrics every 3s from backend
  useEffect(() => {
    let mounted = true;
    const fetchSystem = async () => {
      try {
  const res = await fetch(`${API_BASE}/systemmetrics`);
        if (!res.ok) return;
        const d = await res.json();
        if (!mounted) return;
  const cpuVal = d.cpu ?? systemResources.cpu.value;
  const memVal = d.memory ?? systemResources.memory.value;
  const diskVal = d.disk ?? systemResources.disk.value;
  const netPercent = d.network_percent ?? systemResources.network.value;
  const uptimeSeconds = d.uptime_seconds ?? systemResources.uptime_seconds;
  const loadAvg = d.load_avg ?? systemResources.load_avg;
        const statusFor = (v: number) => v < 30 ? 'excellent' : v < 60 ? 'good' : v < 80 ? 'warning' : 'critical';
        setSystemResources({
          cpu: { value: Math.round(cpuVal), status: statusFor(cpuVal) },
          memory: { value: Math.round(memVal), status: statusFor(memVal) },
          disk: { value: Math.round(diskVal), status: statusFor(diskVal) },
          network: { value: Math.round(netPercent), status: statusFor(netPercent) },
          uptime_seconds: uptimeSeconds,
          load_avg: loadAvg
        });
      } catch (e) {
        // ignore
      }
    };
    fetchSystem();
    const t = setInterval(fetchSystem, 3000);
    return () => { mounted = false; clearInterval(t); };
  }, []);
  const [history, setHistory] = useState<Array<{latency: number; bandwidth: number; packetLoss: number; jitter: number; timestamp: number}>>([]);
  const [showChat, setShowChat] = useState(false);
  const [runningSpeedTest, setRunningSpeedTest] = useState(false);
  const [bandwidthUpdatedAt, setBandwidthUpdatedAt] = useState<number | null>(null);

  const formatUpdatedAt = (ts: number | null) => {
    if (!ts) return 'Last updated: N/A';
    const d = new Date(ts * 1000);
    return `Last updated: ${d.toLocaleTimeString()}`;
  };

  // Reusable handler for running a speed test and refreshing all metrics
  const runSpeedTest = async (e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    try {
      setRunningSpeedTest(true);
  const resp = await fetch(`${API_BASE}/run-speedtest`, { method: 'POST' });
      const json = await resp.json();
      setBandwidthUpdatedAt(json.updatedAt || bandwidthUpdatedAt);
      // refresh full metrics and update all metric cards
  const res = await fetch(`${API_BASE}/realmetrics`);
      const data = await res.json();
      setMetrics({
        latency: {
          value: data.latency || 0,
          status: data.latency < 50 ? 'excellent' : data.latency < 100 ? 'good' : data.latency < 200 ? 'warning' : 'critical',
          trend: 'stable'
        },
        bandwidth: {
          down: data.bandwidth || 0,
          up: data.upload || 0,
          status: data.bandwidth > 50 ? 'excellent' : data.bandwidth > 10 ? 'good' : data.bandwidth > 0 ? 'warning' : 'critical',
          trend: 'stable'
        },
        packetLoss: {
          value: data.packetLoss || 0,
          status: data.packetLoss < 0.1 ? 'excellent' : data.packetLoss < 1 ? 'good' : data.packetLoss < 3 ? 'warning' : 'critical',
          trend: 'stable'
        },
        jitter: {
          value: data.jitter || 0,
          status: data.jitter < 2 ? 'excellent' : data.jitter < 5 ? 'good' : data.jitter < 10 ? 'warning' : 'critical',
          trend: 'stable'
        }
      });
    } catch (err) {
      // ignore errors for now
    } finally {
      setRunningSpeedTest(false);
    }
  };

  // Simulate real-time updates
  useEffect(() => {
    const fetchMetrics = async () => {
      try {
  const res = await fetch(`${API_BASE}/realmetrics`);
        const data = await res.json();
        setMetrics({
          latency: {
            value: data.latency || 0,
            status: data.latency < 50 ? 'excellent' : data.latency < 100 ? 'good' : data.latency < 200 ? 'warning' : 'critical',
            trend: 'stable'
          },
          bandwidth: {
            down: data.bandwidth || 0,
            up: data.upload || 0,
            status: data.bandwidth > 50 ? 'excellent' : data.bandwidth > 10 ? 'good' : data.bandwidth > 0 ? 'warning' : 'critical',
            trend: 'stable'
          },
          packetLoss: {
            value: data.packetLoss || 0,
            status: data.packetLoss < 0.1 ? 'excellent' : data.packetLoss < 1 ? 'good' : data.packetLoss < 3 ? 'warning' : 'critical',
            trend: 'stable'
          },
          jitter: {
            value: data.jitter || 0,
            status: data.jitter < 2 ? 'excellent' : data.jitter < 5 ? 'good' : data.jitter < 10 ? 'warning' : 'critical',
            trend: 'stable'
          }
        });
          if (data.updatedAt) {
            setBandwidthUpdatedAt(data.updatedAt);
          }
        setHistory(h => ([
          ...h,
          {
            latency: data.latency || 0,
            bandwidth: data.bandwidth || data.upload || 0,
            packetLoss: data.packetLoss || 0,
            jitter: data.jitter || 0,
            timestamp: Date.now()
          }
        ].slice(-20)));
      } catch (e) {
        // Optionally handle error
      }
    };
    fetchMetrics();
    const interval = setInterval(fetchMetrics, 10000); // update every 10s
    return () => clearInterval(interval);
  }, []);

  // Short poller for near real-time latency/jitter/packetLoss updates (every 2s)
  useEffect(() => {
    let mounted = true;
    const pollShort = async () => {
      try {
  const res = await fetch(`${API_BASE}/realmetrics`);
        if (!res.ok) return;
        const data = await res.json();
        if (!mounted) return;
        setMetrics(m => ({
          ...m,
          latency: {
            value: data.latency || m.latency.value,
            status: data.latency < 50 ? 'excellent' : data.latency < 100 ? 'good' : data.latency < 200 ? 'warning' : 'critical',
            trend: m.latency.trend
          },
          packetLoss: {
            value: data.packetLoss || m.packetLoss.value,
            status: data.packetLoss < 0.1 ? 'excellent' : data.packetLoss < 1 ? 'good' : data.packetLoss < 3 ? 'warning' : 'critical',
            trend: m.packetLoss.trend
          },
          jitter: {
            value: data.jitter || m.jitter.value,
            status: data.jitter < 2 ? 'excellent' : data.jitter < 5 ? 'good' : data.jitter < 10 ? 'warning' : 'critical',
            trend: m.jitter.trend
          }
        }));
      } catch (e) {
        // ignore short poll errors
      }
    };
    pollShort();
    const t = setInterval(pollShort, 2000);
    return () => {
      mounted = false;
      clearInterval(t);
    };
  }, []);

  // Prepare metrics for AI suggestions (must be outside useEffect)
  const { suggestions: aiSuggestions, loading: aiLoading, error: aiError, sendFeedback } = useNetworkAISuggestions({
    latency: metrics.latency.value,
    bandwidth: metrics.bandwidth.down,
    packetLoss: metrics.packetLoss.value,
    jitter: metrics.jitter.value,
    history
  });
  // No loading indicator, always render dashboard
  return (
    <div className="relative w-full flex flex-col gap-8">
      {/* Project Name Header */}
      <header className="w-full py-6 flex items-center justify-center bg-background border-b border-border mb-2">
        <h1 className="text-3xl font-bold tracking-tight text-primary">Smart Network Analyzer</h1>
      </header>

      {/* Metrics Section (single-row, side-by-side) */}
      <div className="w-full overflow-x-auto">
        <div className="min-w-full grid grid-cols-4 gap-4 min-h-40">
          <MetricCard
            icon={Activity}
            title="Latency"
            value={`${metrics.latency.value.toFixed(1)} ms`}
            status={metrics.latency.status}
            trend={metrics.latency.trend}
            description="Time for data to travel across the network."
            onClick={() => navigate('/latency')}
          />
          <div className="relative">
            <MetricCard
              icon={Wifi}
              title="Bandwidth"
              value={`${metrics.bandwidth.down.toFixed(1)} Mbps`}
              subValue={`Up: ${metrics.bandwidth.up.toFixed(1)} Mbps`}
              status={metrics.bandwidth.status}
              trend={metrics.bandwidth.trend}
              description="Maximum data transfer rate of your network."
              onClick={() => navigate('/bandwidth')}
            />
            {/* Timestamp in top-left of the wrapper */}
            <div className="absolute top-3 left-3 text-xs text-muted-foreground">
              {formatUpdatedAt(bandwidthUpdatedAt)}
            </div>
          </div>
          <MetricCard
            icon={Zap}
            title="Packet Loss"
            value={`${metrics.packetLoss.value.toFixed(2)} %`}
            status={metrics.packetLoss.status}
            trend={metrics.packetLoss.trend}
            description="Percentage of lost data packets in transmission."
            onClick={() => navigate('/packetloss')}
          />
          <MetricCard
            icon={HardDrive}
            title="Jitter"
            value={`${metrics.jitter.value.toFixed(1)} ms`}
            status={metrics.jitter.status}
            trend={metrics.jitter.trend}
            description="Variation in delay of received data packets."
            onClick={() => navigate('/jitter')}
          />
        </div>

        {/* Centered Run Speed Test button below metrics */}
        <div className="w-full flex justify-center mt-4">
          <button
            className="bg-primary text-white px-4 py-2 rounded shadow hover:bg-primary/90 transition flex items-center gap-2"
            onClick={runSpeedTest}
            disabled={runningSpeedTest}
          >
            {runningSpeedTest ? (
              <svg className="animate-spin h-5 w-5" viewBox="0 0 24 24">
                <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" fill="none"></circle>
                <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v4a4 4 0 00-4 4H4z"></path>
              </svg>
            ) : (
              'Run Speed Test'
            )}
          </button>
        </div>
      </div>

      {/* Graph + System Resources Section */}
      <div className="w-full flex flex-col md:flex-row gap-4">
        <div className="flex-1">
          <NetworkChart metrics={metrics} />
        </div>
        <div className="w-full md:w-80 lg:w-96">
          <SystemResourcesPanel resources={systemResources} />
        </div>
      </div>

      {/* AI Analysis Section */}
      <div className="w-full">
        <Card className="cursor-pointer hover:shadow-lg transition border-2 border-primary" onClick={() => navigate('/ai-analysis')}>
          <CardHeader>
            <CardTitle>AI Analysis</CardTitle>
          </CardHeader>
          <CardContent>
            {aiLoading && <div className="text-muted-foreground">Analyzing network...</div>}
            {aiError && <div className="text-red-500">{aiError}</div>}
            <ul className="list-disc pl-5 space-y-2">
              {aiSuggestions.map((s, idx) => (
                <li key={idx}>{s.suggestion}</li>
              ))}
            </ul>
          </CardContent>
        </Card>
      </div>

      {/* Alerts Section */}
      <div className="w-full">
        <AlertsPanel />
      </div>

      {/* Floating Chatbot Window (bottom right) */}
      {showChat && (
        <div className="fixed bottom-6 right-6 z-50 w-96 max-w-full bg-card rounded-lg shadow-lg border border-primary flex flex-col">
          <Chatbot
            metrics={{
              latency: metrics.latency.value,
              bandwidth: metrics.bandwidth.down,
              upload: metrics.bandwidth.up,
              packetLoss: metrics.packetLoss.value,
              jitter: metrics.jitter.value,
              suggestions: aiSuggestions.map(s => s.suggestion)
            }}
            onClose={() => setShowChat(false)}
          />
        </div>
      )}

      {/* Floating Chat Icon to open chat */}
      {!showChat && (
        <button
          className="fixed bottom-6 right-6 z-40 bg-primary text-white rounded-full shadow-lg flex items-center gap-2 px-5 h-16 hover:bg-primary/90 transition"
          onClick={() => setShowChat(true)}
          aria-label="Open AI Chat"
        >
          <svg xmlns="http://www.w3.org/2000/svg" className="h-8 w-8" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 10h.01M12 10h.01M16 10h.01M21 12c0 4.418-4.03 8-9 8a9.77 9.77 0 01-4-.8l-4.28 1.07a1 1 0 01-1.22-1.22l1.07-4.28A8.96 8.96 0 013 12c0-4.418 4.03-8 9-8s9 3.582 9 8z" />
          </svg>
          <span className="font-semibold text-lg">Chat with AI</span>
        </button>
      )}
    </div>
  );
}
export default NetworkDashboard;