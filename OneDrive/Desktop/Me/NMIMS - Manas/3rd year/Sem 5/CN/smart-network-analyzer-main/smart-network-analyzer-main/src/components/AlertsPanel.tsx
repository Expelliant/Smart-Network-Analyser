import React, { useState, useEffect, useRef } from 'react';
// API base: prefer Vite env var VITE_API_BASE else default to hostname:8000
const VITE_API_BASE: string | undefined = (import.meta as any)?.env?.VITE_API_BASE;
const API_BASE = VITE_API_BASE || `http://${window.location.hostname}:8000`;
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { AlertTriangle, CheckCircle, XCircle, Clock, X } from 'lucide-react';
import { cn } from '@/lib/utils';
import { toast } from '@/hooks/use-toast';

interface Alert {
  id: string;
  type: 'warning' | 'critical' | 'info';
  title: string;
  message: string;
  timestamp: Date;
  acknowledged: boolean;
  // local augmentation
  occurrences?: number;
}

const alertTypeConfig = {
  warning: {
    icon: AlertTriangle,
    color: 'text-metric-warning',
    bgColor: 'bg-metric-warning/10',
    borderColor: 'border-metric-warning/20'
  },
  critical: {
    icon: XCircle,
    color: 'text-metric-critical',
    bgColor: 'bg-metric-critical/10',
    borderColor: 'border-metric-critical/20'
  },
  info: {
    icon: CheckCircle,
    color: 'text-primary',
    bgColor: 'bg-primary/10',
    borderColor: 'border-primary/20'
  }
};

export const AlertsPanel: React.FC = () => {
  const [alerts, setAlerts] = useState<Alert[]>(() => {
    try {
      const raw = localStorage.getItem('sna_alerts_v1')
      if (raw) {
        const parsed = JSON.parse(raw) as any[]
        return parsed.map(a => ({ ...a, timestamp: new Date(a.timestamp) }))
      }
    } catch (e) {
      // ignore
    }
    return []
  });
  const [newAlertId, setNewAlertId] = useState<string | null>(null)

  const acknowledgeAlert = (id: string) => {
    // optimistic update + attempt to notify backend
    setAlerts(prev => prev.map(alert => alert.id === id ? { ...alert, acknowledged: true } : alert));
    // try to notify backend if endpoint exists
    (async () => {
      try {
  await fetch(`${API_BASE}/alerts/ack`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id }) })
      } catch (e) {
        // ignore; local state remains authoritative
      }
    })()
  };

  const dismissAlert = (id: string) => {
    setAlerts(prev => prev.filter(alert => alert.id !== id));
    (async () => {
      try {
  await fetch(`${API_BASE}/alerts/dismiss`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id }) })
      } catch (e) {
        // ignore
      }
    })()
  };

  const getTimeAgo = (timestamp: Date) => {
    const minutes = Math.floor((Date.now() - timestamp.getTime()) / 60000);
    if (minutes < 1) return 'Just now';
    if (minutes < 60) return `${minutes}m ago`;
    const hours = Math.floor(minutes / 60);
    if (hours < 24) return `${hours}h ago`;
    return `${Math.floor(hours / 24)}d ago`;
  };

  // Simulate new alerts occasionally
  // Real-time alerting: try SSE first, otherwise poll /realmetrics and generate alerts
  useEffect(() => {
    let mounted = true
    let es: EventSource | null = null
    let pollId: any = null
    const backoffRef = { ms: 1000 }
    const maxBackoff = 30000
    const jitter = (n: number) => Math.floor(n * (0.5 + Math.random() * 0.5))
    const connectedRef = { connected: false }
    const esRef = { current: null as EventSource | null }

    const pushAlert = (incoming: Alert) => {
      setAlerts(prev => {
        // If exact id exists, increment occurrences
        const byId = prev.find(x => x.id === incoming.id)
        if (byId) {
          const updated = prev.map(x => x.id === incoming.id ? { ...x, occurrences: (x.occurrences || 1) + 1 } : x)
          try { localStorage.setItem('sna_alerts_v1', JSON.stringify(updated)) } catch (e) {}
          return updated
        }
        // dedupe by message+type fingerprint
        const fingerprint = `${incoming.type}:${incoming.message}`
        const byFingerprint = prev.find(x => `${x.type}:${x.message}` === fingerprint)
        if (byFingerprint) {
          const updated = prev.map(x => `${x.type}:${x.message}` === fingerprint ? { ...x, occurrences: (x.occurrences || 1) + 1 } : x)
          try { localStorage.setItem('sna_alerts_v1', JSON.stringify(updated)) } catch (e) {}
          return updated
        }

        const a = { ...incoming, occurrences: incoming.occurrences || 1 }
        const next = [a, ...prev].slice(0, 20)
        try { localStorage.setItem('sna_alerts_v1', JSON.stringify(next)) } catch (e) {}
        setNewAlertId(a.id)
        setTimeout(() => setNewAlertId(null), 3000)
        return next
      })
      // toast for critical alerts so user notices
      try {
        if (incoming.type === 'critical') {
          toast({ title: incoming.title, description: incoming.message })
        }
      } catch (e) {}
    }

    // SSE connect with reconnect/backoff
    const connectSSE = () => {
      try {
  const url = `${API_BASE}/alerts/stream`
        const ev = new EventSource(url)
        es = ev
        esRef.current = ev
        connectedRef.connected = false
        ev.onopen = () => {
          // connected
          connectedRef.connected = true
          backoffRef.ms = 1000
          // stop polling fallback when SSE is connected
          if (pollId) { clearInterval(pollId); pollId = null }
        }
        ev.onmessage = (evm) => {
          try {
            const obj = JSON.parse(evm.data)
            if (!obj) return
            const evt = obj.event || obj.type
            if (evt === 'snapshot') {
              // snapshot may contain a single alert or many; normalize
              const a = obj.alert
              if (a) {
                pushAlert({ id: a.id, type: a.type, title: a.title || 'Alert', message: a.message || '', timestamp: new Date(a.timestamp * 1000 || a.timestamp || Date.now()), acknowledged: !!a.acknowledged })
              }
            } else if (evt === 'new') {
              const a = obj.alert || obj
              pushAlert({ id: a.id || Date.now().toString(), type: a.type || 'info', title: a.title || 'Alert', message: a.message || '', timestamp: new Date((a.timestamp || Date.now()) * 1000 || a.timestamp || Date.now()), acknowledged: !!a.acknowledged })
            } else if (evt === 'ack') {
              const a = obj.alert || obj
              setAlerts(prev => prev.map(x => x.id === a.id ? { ...x, acknowledged: true } : x))
            } else if (evt === 'dismiss') {
              const a = obj.alert || obj
              setAlerts(prev => prev.filter(x => x.id !== a.id))
            } else if (evt === 'heartbeat') {
              // ignore
            } else {
              // Unknown shape: try to coerce
              if (obj.id && obj.message) {
                pushAlert({ id: obj.id, type: obj.type || 'info', title: obj.title || 'Alert', message: obj.message, timestamp: new Date(obj.timestamp || Date.now()), acknowledged: !!obj.acknowledged })
              }
            }
          } catch (e) {}
        }
        ev.onerror = () => {
          try { ev.close() } catch (e) {}
          es = null
          esRef.current = null
          connectedRef.connected = false
          // schedule reconnect with backoff + jitter
          const wait = Math.min(maxBackoff, backoffRef.ms)
          const j = jitter(wait)
          backoffRef.ms = Math.min(maxBackoff, backoffRef.ms * 2)
          setTimeout(() => {
            if (mounted) connectSSE()
          }, j)
        }
      } catch (e) {
        es = null
        // if connect fails, try again later with backoff
        const wait = Math.min(maxBackoff, backoffRef.ms)
        const j = jitter(wait)
        backoffRef.ms = Math.min(maxBackoff, backoffRef.ms * 2)
        setTimeout(() => { if (mounted) connectSSE() }, j)
      }
    }

  // Polling fallback: poll /realmetrics every 5s and generate alerts based on thresholds
    let lastMetrics: any = null
    const poll = async () => {
      try {
  const res = await fetch(`${API_BASE}/realmetrics`)
        if (!res.ok) return
        const data = await res.json()
        if (!mounted) return
        // Compare with lastMetrics to detect spikes/drops
        const addIf = (cond: boolean, type: Alert['type'], title: string, message: string) => {
          if (cond) {
            const id = `${type}:${message}`
            pushAlert({ id, type, title, message, timestamp: new Date(), acknowledged: false })
          }
        }

        // thresholds
        addIf(data.latency != null && data.latency > 200, 'critical', 'Critical latency', `Latency ${data.latency} ms`)
        addIf(data.latency != null && data.latency > 100 && data.latency <= 200, 'warning', 'High latency', `Latency ${data.latency} ms`)
        addIf(data.packetLoss != null && data.packetLoss > 3, 'critical', 'Critical packet loss', `Packet loss ${data.packetLoss}%`)
        addIf(data.packetLoss != null && data.packetLoss > 1 && data.packetLoss <= 3, 'warning', 'Packet loss', `Packet loss ${data.packetLoss}%`)
        addIf((data.bandwidth == null && data.upload == null) || (data.bandwidth != null && data.bandwidth < 10), 'warning', 'Low bandwidth', `Bandwidth ${data.bandwidth ?? 'unknown'} Mbps`)
        addIf(data.jitter != null && data.jitter > 15, 'warning', 'High jitter', `Jitter ${data.jitter} ms`)

        // detect sudden spikes compared to last sample
        if (lastMetrics) {
          if (data.latency != null && lastMetrics.latency != null && data.latency > lastMetrics.latency * 1.5) {
            pushAlert({ id: `spike:latency:${Date.now()}`, type: 'critical', title: 'Latency spike', message: `Latency spiked from ${lastMetrics.latency} to ${data.latency} ms`, timestamp: new Date(), acknowledged: false })
          }
          if (data.packetLoss != null && lastMetrics.packetLoss != null && data.packetLoss > lastMetrics.packetLoss * 2 && data.packetLoss > 1) {
            pushAlert({ id: `spike:packet:${Date.now()}`, type: 'critical', title: 'Packet loss spike', message: `Packet loss increased to ${data.packetLoss}%`, timestamp: new Date(), acknowledged: false })
          }
        }

        lastMetrics = data
      } catch (e) {
        // ignore
      }
    }

    // Start SSE initially; polling will be used as fallback whenever not connected
    connectSSE()
    // start a polling loop that will only run when SSE not connected
    const pollLoop = () => {
      if (!esRef.current) {
        poll()
        pollId = setInterval(poll, 5000)
      }
    }
    // give SSE a short window to connect, then start polling if needed
    const startFallbackTimer = setTimeout(pollLoop, 800)

    return () => {
      mounted = false
      try { if (esRef.current) esRef.current.close() } catch (e) {}
      try { if (es) es.close() } catch (e) {}
      if (pollId) clearInterval(pollId)
      clearTimeout(startFallbackTimer)
    }
  }, [])

  const unacknowledgedCount = alerts.filter(alert => !alert.acknowledged).length;

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-4">
        <CardTitle className="flex items-center gap-2">
          <div className="w-3 h-3 bg-warning rounded-full animate-glow" />
          Active Alerts
          {unacknowledgedCount > 0 && (
            <Badge variant="destructive" className="ml-2">
              {unacknowledgedCount}
            </Badge>
          )}
        </CardTitle>
      </CardHeader>
      <CardContent>
        <div className="space-y-3">
          {alerts.length === 0 ? (
            <div className="text-center text-muted-foreground py-8">
              <CheckCircle className="h-12 w-12 mx-auto mb-4 text-success" />
              <p>All systems running smoothly</p>
            </div>
          ) : (
            alerts.map((alert) => {
              const config = alertTypeConfig[alert.type];
              const Icon = config.icon;
              
              return (
                <div
                  key={alert.id}
                  className={cn(
                    "p-3 rounded-lg border transition-all duration-200",
                    config.bgColor,
                    config.borderColor,
                    alert.acknowledged ? 'opacity-60' : 'shadow-sm'
                  )}
                >
                  <div className="flex items-start justify-between">
                    <div className="flex items-start gap-3 flex-1">
                      <Icon className={cn("h-4 w-4 mt-0.5", config.color)} />
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-2 mb-1">
                          <h4 className="text-sm font-medium text-foreground truncate">
                            {alert.title}
                          </h4>
                          {alert.acknowledged && (
                            <Badge variant="outline" className="text-xs">
                              Acknowledged
                            </Badge>
                          )}
                        </div>
                        <p className="text-xs text-muted-foreground mb-2">
                          {alert.message}
                        </p>
                        <div className="flex items-center gap-1 text-xs text-muted-foreground">
                          <Clock className="h-3 w-3" />
                          {getTimeAgo(alert.timestamp)}
                        </div>
                      </div>
                    </div>
                    <div className="flex items-center gap-1">
                      {!alert.acknowledged && (
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => acknowledgeAlert(alert.id)}
                          className="h-6 w-6 p-0"
                        >
                          <CheckCircle className="h-3 w-3" />
                        </Button>
                      )}
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => dismissAlert(alert.id)}
                        className="h-6 w-6 p-0"
                      >
                        <X className="h-3 w-3" />
                      </Button>
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </CardContent>
    </Card>
  );
};