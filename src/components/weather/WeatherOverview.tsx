'use client';

import React from 'react';
import { ProcessedWeatherData, TargetTimeSlot } from '@/types/weather';
import { AnimatedWeatherIcon } from '@/components/AnimatedWeatherIcon';
import { ArrowUp, ArrowDown, RotateCcw, Minus, Plus } from 'lucide-react';

interface WeatherOverviewProps {
  weather: ProcessedWeatherData;
  isLoading?: boolean;
  selectedSlot?: TargetTimeSlot;
  onSelectCurrent?: () => void;
  isActive?: boolean;
  isReturnMode?: boolean;
  isManual?: boolean;
  manualTemp?: number;
  onManualTempChange?: (temp: number) => void;
  onToggleMode?: (mode: 'live' | 'manual') => void;
}

const PRESET_TEMPS = [-10, 0, 10, 15, 22, 28];

/**
 * 수동 설정 온도에 따른 적정 가상 날씨 코드 매핑
 */
const getVirtualWeatherCodeByTemp = (temp: number): number => {
  if (temp >= 28) return 0;
  if (temp >= 20) return 1;
  if (temp >= 10) return 3;
  if (temp >= 0) return 45;
  return 71;
};

export const WeatherOverview: React.FC<WeatherOverviewProps> = React.memo(
  ({
    weather,
    isLoading = false,
    selectedSlot,
    onSelectCurrent,
    isActive,
    isReturnMode = false,
    isManual = false,
    manualTemp = 15,
    onManualTempChange,
    onToggleMode,
  }) => {
    if (isLoading) {
      return (
        <div className="w-full bg-white rounded-2xl p-5 sm:p-6 border border-slate-200/90 shadow-card animate-pulse">
          <div className="h-5 bg-slate-200 rounded w-28 mb-4" />
          <div className="flex items-center justify-between">
            <div className="space-y-2.5">
              <div className="h-12 bg-slate-200 rounded w-28" />
              <div className="h-4 bg-slate-200 rounded w-36" />
            </div>
            <div className="w-16 h-16 bg-slate-200 rounded-2xl" />
          </div>
        </div>
      );
    }

    const isCurrentActive = isActive !== undefined ? isActive : selectedSlot === 'current';
    const shouldShowReturnGuide =
      !isManual && (isReturnMode || (!isCurrentActive && !!onSelectCurrent));

    // 실제 기온 기준 우선 (보조 표기용 체감 기온은 산출 불가 시 실제 기온으로 폴백)
    const hasApparent =
      typeof weather.currentApparentTemp === 'number' && !isNaN(weather.currentApparentTemp);
    const displayApparent = hasApparent ? weather.currentApparentTemp : weather.currentTemp;

    const handleStep = (step: number) => {
      if (!onManualTempChange) return;
      const next = Math.max(-20, Math.min(35, manualTemp + step));
      onManualTempChange(next);
    };

    const handleSliderChange = (e: React.ChangeEvent<HTMLInputElement>) => {
      if (!onManualTempChange) return;
      const next = parseInt(e.target.value, 10);
      if (!isNaN(next)) {
        onManualTempChange(Math.max(-20, Math.min(35, next)));
      }
    };

    return (
      <section
        onClick={!isManual && shouldShowReturnGuide ? onSelectCurrent : undefined}
        role={!isManual && shouldShowReturnGuide ? 'button' : undefined}
        tabIndex={!isManual && shouldShowReturnGuide ? 0 : undefined}
        onKeyDown={(e) => {
          if (
            !isManual &&
            shouldShowReturnGuide &&
            onSelectCurrent &&
            (e.key === 'Enter' || e.key === ' ')
          ) {
            e.preventDefault();
            onSelectCurrent();
          }
        }}
        className={`w-full rounded-2xl p-5 sm:p-6 border transition-colors duration-200 ease-out select-none flex flex-col justify-between relative group bg-white shadow-card ${
          !isManual && shouldShowReturnGuide ? 'cursor-pointer hover:border-brand-400' : ''
        } ${
          isManual
            ? 'border-brand-300 ring-1 ring-brand-200/70'
            : isCurrentActive
            ? 'border-brand-300/90'
            : 'border-slate-200/90'
        }`}
      >
        <div>
          {/* 상단 제목 및 모드 전환 세그먼트 컨트롤 */}
          <div className="flex items-center justify-between gap-2 flex-wrap mb-4">
            <div className="flex items-center gap-2.5 flex-wrap">
              <h2 className="text-base font-bold tracking-[-0.015em] text-slate-900">
                {isManual ? '기온 직접 설정' : '현재 날씨'}
              </h2>

              {!isManual && shouldShowReturnGuide && (
                <span className="text-[13px] font-semibold text-brand-700 group-hover:text-brand-800 inline-flex items-center gap-1 transition-colors duration-150">
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>현재 날씨로 돌아가기</span>
                </span>
              )}
            </div>

            {onToggleMode && (
              <div
                className="flex items-center bg-[#EEF2F7] p-0.5 rounded-xl border border-slate-200/80 shrink-0"
                onClick={(e) => e.stopPropagation()}
              >
                <button
                  type="button"
                  onClick={() => onToggleMode('live')}
                  className={`px-3 py-1 text-[13px] font-semibold rounded-lg transition-colors duration-150 ease-out active:scale-95 touch-manipulation cursor-pointer ${
                    !isManual
                      ? 'bg-brand-600 text-white shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                  title="현재 관측된 날씨를 기준으로 옷차림 추천"
                >
                  현재 기온
                </button>
                <button
                  type="button"
                  onClick={() => onToggleMode('manual')}
                  className={`px-3 py-1 text-[13px] font-semibold rounded-lg transition-colors duration-150 ease-out active:scale-95 touch-manipulation cursor-pointer ${
                    isManual
                      ? 'bg-brand-600 text-white shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                  title="원하는 기온(-20°C ~ +35°C)을 직접 지정하여 옷차림 확인"
                >
                  직접 설정
                </button>
              </div>
            )}
          </div>

          {/* 메인 기온 인터페이스 */}
          {!isManual ? (
            <div className="flex items-center justify-between gap-4">
              <div>
                <div className="flex items-baseline gap-3">
                  <div className="flex items-baseline gap-1.5">
                    <span className="text-sm font-bold text-brand-600">기온</span>
                    <span
                      className="text-5xl sm:text-6xl font-black text-slate-900 tracking-[-0.04em] leading-none tabular-nums"
                      title={`실제 기온 ${weather.currentTemp}°C`}
                    >
                      {weather.currentTemp}°
                    </span>
                  </div>
                  <span className="text-sm font-medium text-slate-600 tabular-nums">
                    체감 {displayApparent}°
                  </span>
                </div>

                <p className="text-sm font-semibold text-slate-700 mt-2">
                  {weather.currentWeatherLabel}
                </p>
              </div>

              <div className="shrink-0 p-2 rounded-2xl bg-gradient-to-br from-brand-50/70 via-[#F4F6FA] to-sky-50/80 flex items-center justify-center">
                <AnimatedWeatherIcon
                  weatherCode={weather.currentWeatherCode}
                  isDay={weather.currentIsDay}
                  size={64}
                  animated={true}
                />
              </div>
            </div>
          ) : (
            <div className="space-y-4" onClick={(e) => e.stopPropagation()}>
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-3.5">
                  <div className="flex items-baseline select-none tabular-nums">
                    <span className="text-5xl sm:text-6xl font-black tracking-[-0.04em] leading-none text-slate-900">
                      {manualTemp}
                    </span>
                    <span className="text-2xl sm:text-3xl font-bold text-slate-600 ml-1">
                      °C
                    </span>
                  </div>

                  <div className="flex items-center gap-1 bg-[#EEF2F7] p-1 rounded-xl border border-slate-200/80">
                    <button
                      type="button"
                      onClick={() => handleStep(-1)}
                      disabled={manualTemp <= -20}
                      className="p-2 bg-white hover:bg-slate-50 text-slate-700 rounded-lg transition-colors duration-150 active:scale-90 disabled:opacity-35 cursor-pointer shadow-sm"
                      title="1°C 내리기"
                    >
                      <Minus className="w-4 h-4 stroke-[2.5]" />
                    </button>
                    <button
                      type="button"
                      onClick={() => handleStep(1)}
                      disabled={manualTemp >= 35}
                      className="p-2 bg-white hover:bg-brand-50 text-brand-700 rounded-lg transition-colors duration-150 active:scale-90 disabled:opacity-35 cursor-pointer shadow-sm"
                      title="1°C 올리기"
                    >
                      <Plus className="w-4 h-4 stroke-[2.5]" />
                    </button>
                  </div>
                </div>

                <div
                  className="p-2 bg-gradient-to-br from-brand-50/80 to-sky-50/60 rounded-2xl flex items-center justify-center shrink-0"
                  title={`설정 기온(${manualTemp}°C) 가상 날씨`}
                >
                  <AnimatedWeatherIcon
                    weatherCode={getVirtualWeatherCodeByTemp(manualTemp)}
                    isDay={true}
                    size={52}
                    animated={true}
                  />
                </div>
              </div>

              {/* 온도 슬라이더 (-20°C ~ +35°C) */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-[13px] text-slate-600 font-semibold tabular-nums">
                  <span className="text-sky-700">-20°C</span>
                  <span className="text-slate-500 font-medium">원하는 기온으로 조절</span>
                  <span className="text-rose-600">+35°C</span>
                </div>
                <input
                  type="range"
                  min={-20}
                  max={35}
                  step={1}
                  value={manualTemp}
                  onChange={handleSliderChange}
                  aria-label="수동 기준 기온 선택"
                  className="w-full h-2.5 bg-slate-200 rounded-lg appearance-none cursor-pointer accent-brand-600"
                />
              </div>

              {/* 빠른 프리셋 기온 선택 */}
              <div className="flex items-center gap-1.5 flex-wrap">
                <span className="text-[13px] text-slate-500 font-medium mr-1">빠른 선택</span>
                {PRESET_TEMPS.map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => onManualTempChange && onManualTempChange(preset)}
                    className={`px-2.5 py-1 text-[13px] font-semibold rounded-lg border transition-colors duration-150 active:scale-95 cursor-pointer tabular-nums ${
                      manualTemp === preset
                        ? 'bg-brand-600 text-white border-brand-600 shadow-sm'
                        : 'bg-[#EEF2F7] text-slate-700 border-slate-200/80 hover:bg-slate-200/70'
                    }`}
                  >
                    {preset}°C
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* 하단 요약 스트립 (헤어라인 디바이더) */}
        <div className="mt-4 pt-3 border-t border-slate-100 flex items-center justify-between text-[13px] font-medium tabular-nums">
          {!isManual ? (
            <>
              <div className="flex items-center gap-3.5 text-slate-600">
                <span className="flex items-center gap-1">
                  <ArrowUp className="w-3.5 h-3.5 text-rose-500" />
                  최고 <strong className="text-slate-900">{weather.todayMax}°</strong>
                </span>
                <span className="flex items-center gap-1">
                  <ArrowDown className="w-3.5 h-3.5 text-brand-600" />
                  최저 <strong className="text-slate-900">{weather.todayMin}°</strong>
                </span>
              </div>
              <span className="text-slate-600">
                일교차 <strong className="text-slate-800">{weather.todayMax - weather.todayMin}°</strong>
              </span>
            </>
          ) : (
            <div className="flex items-center justify-between w-full gap-2 flex-wrap text-slate-600">
              <span>
                현재 기온{' '}
                <strong className="text-slate-900 font-semibold">{weather.currentTemp}°C</strong>
                {weather.currentTemp !== manualTemp && (
                  <span className="text-brand-700 font-semibold ml-1.5">
                    ({manualTemp - weather.currentTemp > 0
                      ? `+${manualTemp - weather.currentTemp}`
                      : manualTemp - weather.currentTemp}°C 차이)
                  </span>
                )}
              </span>
              <button
                type="button"
                onClick={() => onToggleMode && onToggleMode('live')}
                className="text-brand-600 hover:text-brand-800 underline underline-offset-2 font-semibold cursor-pointer"
              >
                실시간 날씨로 돌아가기
              </button>
            </div>
          )}
        </div>
      </section>
    );
  }
);

WeatherOverview.displayName = 'WeatherOverview';
