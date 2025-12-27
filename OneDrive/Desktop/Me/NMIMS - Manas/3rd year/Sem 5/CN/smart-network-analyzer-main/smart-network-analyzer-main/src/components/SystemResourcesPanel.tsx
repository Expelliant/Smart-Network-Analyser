import React from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Progress } from '@/components/ui/progress';
import { Badge } from '@/components/ui/badge';
import { Cpu, MemoryStick, HardDrive, Wifi } from 'lucide-react';
import { cn } from '@/lib/utils';

interface SystemResourcesPanelProps {
  resources: {
    cpu: { value: number; status: string };
    memory: { value: number; status: string };
    disk: { value: number; status: string };
    network: { value: number; status: string };
    uptime_seconds?: number | null;
    load_avg?: any;
  };
}

const getStatusColor = (status: string) => {
  switch (status) {
    case 'excellent':
      return 'text-metric-excellent';
    case 'good':
      return 'text-metric-good';
    case 'warning':
      return 'text-metric-warning';
    case 'critical':
      return 'text-metric-critical';
    default:
      return 'text-muted-foreground';
  }
};

const getProgressColor = (value: number) => {
  if (value < 30) return 'bg-metric-excellent';
  if (value < 60) return 'bg-metric-good';
  if (value < 80) return 'bg-metric-warning';
  return 'bg-metric-critical';
};

const ResourceItem: React.FC<{
  icon: React.ElementType;
  label: string;
  value: number;
  status: string;
}> = ({ icon: Icon, label, value, status }) => (
  <div className="space-y-2">
    <div className="flex items-center justify-between">
      <div className="flex items-center gap-2">
        <Icon className={cn("h-4 w-4", getStatusColor(status))} />
        <span className="text-sm font-medium">{label}</span>
      </div>
      <div className="flex items-center gap-2">
        <span className="text-sm text-muted-foreground">{value}%</span>
        <Badge variant="outline" className={cn("text-xs", getStatusColor(status))}>
          {status}
        </Badge>
      </div>
    </div>
    <Progress 
      value={value} 
      className="h-2"
      // Custom progress styling would go here
    />
  </div>
);

export const SystemResourcesPanel: React.FC<SystemResourcesPanelProps> = ({ resources }) => {
  const formatUptime = (s?: number | null) => {
    if (!s) return 'N/A';
    const days = Math.floor(s / 86400);
    const hrs = Math.floor((s % 86400) / 3600);
    const mins = Math.floor((s % 3600) / 60);
    return `${days}d ${hrs}h ${mins}m`;
  };
  return (
    <Card className="h-full">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <div className="w-3 h-3 bg-accent rounded-full animate-metric-pulse" />
          System Resources
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-6">
        <ResourceItem
          icon={Cpu}
          label="CPU Usage"
          value={resources.cpu.value}
          status={resources.cpu.status}
        />
        
        <ResourceItem
          icon={MemoryStick}
          label="Memory Usage"
          value={resources.memory.value}
          status={resources.memory.status}
        />
        
        <ResourceItem
          icon={HardDrive}
          label="Disk Usage"
          value={resources.disk.value}
          status={resources.disk.status}
        />
        
        <ResourceItem
          icon={Wifi}
          label="Network Usage"
          value={resources.network.value}
          status={resources.network.status}
        />

        <div className="pt-4 border-t border-border">
          <div className="grid grid-cols-2 gap-4 text-sm">
            <div>
              <span className="text-muted-foreground">Uptime</span>
              <div className="font-mono text-foreground">{formatUptime(resources.uptime_seconds)}</div>
            </div>
            <div>
              <span className="text-muted-foreground">Load Avg</span>
              <div className="font-mono text-foreground">{resources.load_avg ? resources.load_avg.join(', ') : 'N/A'}</div>
            </div>
          </div>
        </div>
      </CardContent>
    </Card>
  );
};