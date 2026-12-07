'use client';

import React from 'react';
import { AnimatedWeatherIcon } from '@/components/AnimatedWeatherIcon';

interface WeatherIconProps {
  weatherCode: number;
  className?: string;
  isDay?: boolean;
  size?: number;
  animated?: boolean;
}

export const WeatherIcon: React.FC<WeatherIconProps> = React.memo(
  ({
    weatherCode,
    className = 'w-6 h-6',
    isDay,
    size,
    animated = false,
  }) => {
    return (
      <AnimatedWeatherIcon
        weatherCode={weatherCode}
        className={className}
        isDay={isDay}
        size={size}
        animated={animated}
      />
    );
  }
);

WeatherIcon.displayName = 'WeatherIcon';
