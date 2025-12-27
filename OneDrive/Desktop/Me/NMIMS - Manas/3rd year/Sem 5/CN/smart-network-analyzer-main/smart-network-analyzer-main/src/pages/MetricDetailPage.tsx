import React, { useEffect, useState } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { AreaChart, Area, LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer } from 'recharts';
import { useLocation, useNavigate } from 'react-router-dom';
import { Button } from '@/components/ui/button';

const metricDetails: Record<string, { title: string; description: string; tips: string[]; unit: string }> = {
  latency: {
    title: 'Latency Details',
    description: 'Latency measures the time it takes for data to travel from source to destination. Lower latency means faster response times.',
    tips: [
      'Reduce the number of devices on your network.',
      'Use a wired connection for lower latency.',
      'Close background applications that use the internet.',
      'Check for firmware updates on your router.'
    ],
    unit: 'ms'
  },
  bandwidth: {
    title: 'Bandwidth Details',
    description: 'Bandwidth is the maximum rate of data transfer across your network. Higher bandwidth allows more data to be transmitted.',
    tips: [
      'Upgrade your internet plan for higher bandwidth.',
      'Use modern routers that support higher speeds.',
      'Limit streaming and large downloads during critical tasks.'
    ],
    unit: 'Mbps'
  },
  packetloss: {
    title: 'Packet Loss Details',
    description: 'Packet loss occurs when data packets fail to reach their destination. This can cause interruptions in your connection.',
    tips: [
      'Check cables and connectors for damage.',
      'Reduce wireless interference.',
      'Restart your modem and router.'
    ],
    unit: '%'
  },
  jitter: {
    title: 'Jitter Details',
    description: 'Jitter is the variation in packet arrival times. High jitter can cause poor audio/video quality.',
    tips: [
      'Use a wired connection for stability.',
      'Minimize simultaneous network activities.',
      'Ensure your router is not overloaded.'
    ],
    unit: 'ms'
  }
};

const getSimulatedValue = (metric: string) => {
  switch (metric) {
    case 'latency':
      return 20 + Math.random() * 180;
    case 'bandwidth':
      return 100 + Math.random() * 900;
    case 'packetloss':
      return Math.random() * 5;
    case 'jitter':
      return 1 + Math.random() * 30;
    default:
      return 0;
  }
};


const MetricDetailPage: React.FC = () => {
  // API base: prefer Vite env var VITE_API_BASE else default to hostname:8000
  const VITE_API_BASE: string | undefined = (import.meta as any)?.env?.VITE_API_BASE;
  const API_BASE = VITE_API_BASE || `http://${window.location.hostname}:8000`;
  const location = useLocation();
  const navigate = useNavigate();
  const metric = location.pathname.split('/').pop()?.toLowerCase() || '';
  const details = metricDetails[metric] || {
    title: 'Metric Details',
    description: 'No details available for this metric.',
    tips: [],
    unit: ''
  };

  const [chartData, setChartData] = useState<{ time: string; value: number }[]>([]);
  const [current, setCurrent] = useState<number>(getSimulatedValue(metric));

  useEffect(() => {
    let mounted = true;
    const fetchAndUpdate = async () => {
      try {
  const res = await fetch(`${API_BASE}/realmetrics`);
        if (!res.ok) throw new Error('non-200');
        const data = await res.json();
        let val = 0;
        switch (metric) {
          case 'latency':
            val = data.latency ?? getSimulatedValue(metric);
            break;
          case 'bandwidth':
            // show download as primary
            val = data.bandwidth ?? data.download ?? getSimulatedValue(metric);
            break;
          case 'packetloss':
            val = data.packetLoss ?? getSimulatedValue(metric);
            break;
          case 'jitter':
            val = data.jitter ?? getSimulatedValue(metric);
            break;
          default:
            val = getSimulatedValue(metric);
        }
        if (!mounted) return;
        const now = new Date();
        const timeLabel = now.toLocaleTimeString();
        setCurrent(val);
        setChartData(prev => [...prev, { time: timeLabel, value: val }].slice(-20));
      } catch (err) {
        // fallback to simulated value on error
        const now = new Date();
        const timeLabel = now.toLocaleTimeString();
        const newValue = getSimulatedValue(metric);
        if (!mounted) return;
        setCurrent(newValue);
        setChartData(prev => [...prev, { time: timeLabel, value: newValue }].slice(-20));
      }
    };

    // initial fetch immediately, then interval
    fetchAndUpdate();
    const interval = setInterval(fetchAndUpdate, 2000);
    return () => {
      mounted = false;
      clearInterval(interval);
    };
  }, [metric]);

  return (
    <div className="min-h-screen flex flex-col items-center justify-center bg-background p-6">
      <div className="flex flex-row items-start gap-4 w-full max-w-3xl mb-8">
        <Button variant="outline" onClick={() => navigate(-1)}>
          ← Back
        </Button>
        <Card className="flex-1">
          <CardHeader>
            <CardTitle>{details.title}</CardTitle>
          </CardHeader>
          <CardContent>
            <p className="mb-4 text-muted-foreground">{details.description}</p>
            <div className="mb-4">
              <span className="font-semibold">Current Value: </span>
              <span>{current.toFixed(2)} {details.unit}</span>
            </div>
            <div className="h-64 w-full mb-4">
              <ResponsiveContainer width="100%" height="100%">
                {metric === 'bandwidth' ? (
                  <LineChart data={chartData}>
                    <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" />
                    <XAxis dataKey="time" stroke="hsl(var(--muted-foreground))" fontSize={12} />
                    <YAxis stroke="hsl(var(--muted-foreground))" fontSize={12} />
                    <Tooltip formatter={(v: number) => `${v.toFixed(2)} ${details.unit}`} />
                    <Line type="monotone" dataKey="value" stroke="hsl(var(--primary))" strokeWidth={2} dot={false} />
                  </LineChart>
                ) : (
                  <AreaChart data={chartData}>
                    <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" />
                    <XAxis dataKey="time" stroke="hsl(var(--muted-foreground))" fontSize={12} />
                    <YAxis stroke="hsl(var(--muted-foreground))" fontSize={12} />
                    <Tooltip formatter={(v: number) => `${v.toFixed(2)} ${details.unit}`} />
                    <Area type="monotone" dataKey="value" stroke="hsl(var(--primary))" fill="hsl(var(--primary))" fillOpacity={0.2} strokeWidth={2} />
                  </AreaChart>
                )}
              </ResponsiveContainer>
            </div>
            {details.tips.length > 0 && (
              <>
                <h4 className="font-semibold mb-2">Tips to Improve:</h4>
                <ul className="list-disc pl-5 space-y-1">
                  {details.tips.map((tip, idx) => (
                    <li key={idx}>{tip}</li>
                  ))}
                </ul>
              </>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
};

export default MetricDetailPage;
