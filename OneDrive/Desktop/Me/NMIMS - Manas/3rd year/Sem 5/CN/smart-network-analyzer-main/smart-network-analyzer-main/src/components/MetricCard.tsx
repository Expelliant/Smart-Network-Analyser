import React from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { LucideIcon, TrendingUp, TrendingDown, Minus } from 'lucide-react';
import { cn } from '@/lib/utils';

interface MetricCardProps {
  title: string;
  value: string;
  subValue?: string;
  status: 'excellent' | 'good' | 'warning' | 'critical';
  trend: 'up' | 'down' | 'stable';
  icon: LucideIcon;
  description: string;
  onClick?: () => void;
}

const statusConfig = {
  excellent: {
    badge: 'bg-metric-excellent text-white',
    card: 'border-metric-excellent/20 bg-gradient-to-br from-metric-excellent/5 to-transparent',
    icon: 'text-metric-excellent'
  },
  good: {
    badge: 'bg-metric-good text-white', 
    card: 'border-metric-good/20 bg-gradient-to-br from-metric-good/5 to-transparent',
    icon: 'text-metric-good'
  },
  warning: {
    badge: 'bg-metric-warning text-black',
    card: 'border-metric-warning/20 bg-gradient-to-br from-metric-warning/5 to-transparent', 
    icon: 'text-metric-warning'
  },
  critical: {
    badge: 'bg-metric-critical text-white',
    card: 'border-metric-critical/20 bg-gradient-to-br from-metric-critical/5 to-transparent',
    icon: 'text-metric-critical'
  }
};

const trendIcons = {
  up: TrendingUp,
  down: TrendingDown,
  stable: Minus
};

export const MetricCard: React.FC<MetricCardProps> = ({
  title,
  value,
  subValue,
  status,
  trend,
  icon: Icon,
  description,
  onClick
}) => {
  const config = statusConfig[status];
  const TrendIcon = trendIcons[trend];
  const titleCase = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

  return (
    <Card
      className={cn(
        "transition-all duration-300 hover:shadow-lg hover:scale-[1.02] cursor-pointer min-h-40 py-6 text-lg",
        config.card
      )}
      onClick={onClick}
      role={onClick ? "button" : undefined}
      tabIndex={onClick ? 0 : undefined}
    >
      <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
        <CardTitle className="text-base font-semibold text-muted-foreground">
          {title}
        </CardTitle>
        <div className="flex items-center gap-2">
          <Icon className={cn("h-5 w-5", config.icon)} />
          <Badge className={cn("text-sm px-3 py-1", config.badge)}>
            {titleCase(status)}
          </Badge>
        </div>
      </CardHeader>
      <CardContent>
        <div className="flex items-baseline justify-between">
          <div>
            <div className="text-3xl font-bold text-foreground">
              {value}
            </div>
            {subValue && (
              <div className="text-base text-muted-foreground mt-1">
                {subValue}
              </div>
            )}
          </div>
          <div className="flex items-center text-sm text-muted-foreground">
            <TrendIcon className="h-4 w-4 mr-1" />
            {titleCase(trend)}
          </div>
        </div>
        <p className="text-sm text-muted-foreground mt-2">
          {description}
        </p>
      </CardContent>
    </Card>
  );
};