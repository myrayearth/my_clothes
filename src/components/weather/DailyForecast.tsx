'use client';

import React from 'react';
import { DailyForecastItem } from '@/types/weather';
import { AnimatedWeatherIcon } from '@/components/AnimatedWeatherIcon';

interface DailyForecastProps {
  forecasts: DailyForecastItem[];
  selectedDate?: string | null;
  onSelectDate?: (date: string, item: DailyForecastItem) => void;
}

export const DailyForecast: React.FC<DailyForecastProps> = React.memo(
  ({ forecasts, selectedDate, onSelectDate }) => {
    // 내일부터 6일간(D+1 ~ D+6, 총 6개 카드) 렌더링
    const displayForecasts = forecasts.slice(0, 6);

    return (
      <section
        aria-label="주간 날씨 예보"
        className="w-full bg-white rounded-2xl p-2.5 sm:p-3 border border-slate-200/90 shadow-card"
      >
        <div className="grid grid-cols-6 gap-1 sm:gap-2 w-full">
          {displayForecasts.map((day) => {
            const isSelected = selectedDate === day.date;
            const dayNumber = day.date ? parseInt(day.date.split('-')[2], 10) : null;

            const displayMax = day.apparentTempMax ?? day.tempMax;
            const displayMin = day.apparentTempMin ?? day.tempMin;
            const isDiff =
              (day.apparentTempMax !== undefined && day.apparentTempMax !== day.tempMax) ||
              (day.apparentTempMin !== undefined && day.apparentTempMin !== day.tempMin);

            return (
              <button
                key={day.date}
                type="button"
                onClick={() => onSelectDate?.(day.date, day)}
                aria-pressed={isSelected}
                className={`flex flex-col items-center justify-between w-full py-2 sm:py-2.5 px-0.5 sm:px-1.5 rounded-xl border text-center transition-colors duration-150 ease-out touch-manipulation select-none active:scale-95 cursor-pointer ${
                  isSelected
                    ? 'bg-brand-600 text-white border-brand-600 shadow-sm'
                    : 'bg-[#F8FAFC] border-slate-200/70 hover:bg-[#EEF2F7] text-slate-800 hover:border-slate-300'
                }`}
                title={`${day.dayName} 체감 ${displayMax}°/${displayMin}° (실제 기온 ${day.tempMax}°/${day.tempMin}°)`}
              >
                {/* 요일 및 일자 */}
                <div className="flex flex-col items-center tabular-nums">
                  <span
                    className={`text-xs sm:text-[13px] font-bold leading-tight ${
                      isSelected ? 'text-white' : 'text-slate-800'
                    }`}
                  >
                    {day.dayName}
                  </span>
                  {dayNumber && (
                    <span
                      className={`text-xs leading-tight mt-0.5 ${
                        isSelected ? 'text-brand-100' : 'text-slate-500'
                      }`}
                    >
                      {dayNumber}일
                    </span>
                  )}
                </div>

                {/* 정적 경량 날씨 아이콘 */}
                <div className="my-1.5 flex items-center justify-center">
                  <AnimatedWeatherIcon
                    weatherCode={day.weatherCode}
                    isDay={true}
                    size={30}
                    animated={false}
                    className="mx-auto"
                  />
                </div>

                {/* 날씨 상태 요약 */}
                <div
                  className={`text-xs truncate w-full mb-1 px-0.5 ${
                    isSelected ? 'text-brand-100' : 'text-slate-500'
                  }`}
                >
                  {day.weatherLabel}
                </div>

                {/* 체감 최고/최저 기온 */}
                <div className="flex flex-col items-center gap-0.5 tabular-nums">
                  <div className="flex items-center justify-center gap-0.5 text-xs sm:text-[13px] font-bold leading-none">
                    <span className={isSelected ? 'text-white' : 'text-slate-900'}>
                      {displayMax}°
                    </span>
                    <span className={isSelected ? 'text-brand-200' : 'text-slate-400'}>/</span>
                    <span
                      className={`font-semibold ${
                        isSelected ? 'text-brand-100' : 'text-slate-600'
                      }`}
                    >
                      {displayMin}°
                    </span>
                  </div>
                  {isDiff && (
                    <span
                      className={`hidden sm:inline text-xs leading-tight ${
                        isSelected ? 'text-brand-100' : 'text-slate-500'
                      }`}
                    >
                      기온 {day.tempMax}°/{day.tempMin}°
                    </span>
                  )}
                </div>
              </button>
            );
          })}
        </div>
      </section>
    );
  }
);

DailyForecast.displayName = 'DailyForecast';
