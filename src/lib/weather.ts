import {
  ForecastApiResponse,
  ProcessedWeatherData,
  TargetTimeSlot,
  TimeSlotWeatherItem,
  DailyForecastItem,
} from '@/types/weather';
import { getEffectiveDateStringForTimeZone, getWeekdayIndexFromIsoDate } from './dateUtils';

/**
 * WMO Weather Code 한국어 명칭 및 아이콘 타입 매핑
 */
export function getWeatherInterpretation(code: number): {
  label: string;
  iconName: 'sun' | 'cloud' | 'cloud-sun' | 'cloud-rain' | 'cloud-snow' | 'cloud-lightning' | 'cloud-fog';
} {
  switch (code) {
    case 0:
      return { label: '맑음', iconName: 'sun' };
    case 1:
      return { label: '대체로 맑음', iconName: 'cloud-sun' };
    case 2:
      return { label: '구름 조금', iconName: 'cloud-sun' };
    case 3:
      return { label: '흐림', iconName: 'cloud' };
    case 45:
    case 48:
      return { label: '안개', iconName: 'cloud-fog' };
    case 51:
    case 53:
    case 55:
      return { label: '이슬비', iconName: 'cloud-rain' };
    case 56:
    case 57:
      return { label: '어는 이슬비', iconName: 'cloud-rain' };
    case 61:
    case 63:
    case 65:
      return { label: '비', iconName: 'cloud-rain' };
    case 66:
    case 67:
      return { label: '어는 비', iconName: 'cloud-rain' };
    case 71:
    case 73:
    case 75:
    case 77:
      return { label: '눈', iconName: 'cloud-snow' };
    case 80:
    case 81:
    case 82:
      return { label: '소나기', iconName: 'cloud-rain' };
    case 85:
    case 86:
      return { label: '눈보라/소낙눈', iconName: 'cloud-snow' };
    case 95:
    case 96:
    case 99:
      return { label: '뇌우', iconName: 'cloud-lightning' };
    default:
      return { label: '구름', iconName: 'cloud' };
  }
}

const WEATHER_CACHE_TTL_MS = 20 * 60 * 1000; // 20분 캐시

interface WeatherCacheEntry {
  timestamp: number;
  data: ProcessedWeatherData;
}

const memoryWeatherCache = new Map<string, WeatherCacheEntry>();
const inFlightWeatherRequests = new Map<string, Promise<ProcessedWeatherData>>();

function getWeatherCacheKey(latitude: number, longitude: number): string {
  return `${latitude.toFixed(2)},${longitude.toFixed(2)}`;
}

function isWeatherCacheValid(entry: WeatherCacheEntry): boolean {
  if (!entry || !entry.data || Date.now() - entry.timestamp >= WEATHER_CACHE_TTL_MS) {
    return false;
  }
  const { effectiveDateStr, hour } = getEffectiveDateStringForTimeZone(
    new Date(),
    entry.data.timezone
  );
  return (
    entry.data.effectiveDate === effectiveDateStr &&
    entry.data.fetchedHour === hour
  );
}

function readCachedWeather(cacheKey: string): ProcessedWeatherData | null {
  const mem = memoryWeatherCache.get(cacheKey);
  if (mem) {
    if (isWeatherCacheValid(mem)) {
      return mem.data;
    }
    memoryWeatherCache.delete(cacheKey);
  }

  if (typeof window !== 'undefined' && window.sessionStorage) {
    try {
      const storageKey = `ondofit_weather_v1_${cacheKey}`;
      const raw = sessionStorage.getItem(storageKey);
      if (raw) {
        const parsed: WeatherCacheEntry = JSON.parse(raw);
        if (isWeatherCacheValid(parsed)) {
          memoryWeatherCache.set(cacheKey, parsed);
          return parsed.data;
        }
        sessionStorage.removeItem(storageKey);
      }
    } catch {
      // 캐시 파싱 실패 시 무시하고 재조회
    }
  }

  return null;
}

function writeCachedWeather(cacheKey: string, data: ProcessedWeatherData): void {
  const entry: WeatherCacheEntry = { timestamp: Date.now(), data };
  memoryWeatherCache.set(cacheKey, entry);

  if (typeof window !== 'undefined' && window.sessionStorage) {
    try {
      sessionStorage.setItem(`ondofit_weather_v1_${cacheKey}`, JSON.stringify(entry));
    } catch {
      // sessionStorage quota 초과 등 안전 무시
    }
  }
}

/**
 * Open-Meteo Forecast API 호출 및 데이터 가공
 * - 좌표 기반 20분 TTL 메모리 + sessionStorage 캐싱 및 동시 요청 병합
 * - 새벽 02:00 롤오버 지원을 위해 past_days=1을 포함하여 전일 08/13/19시 데이터 확보
 */
export async function fetchWeatherData(
  latitude: number,
  longitude: number,
  options?: { forceRefresh?: boolean }
): Promise<ProcessedWeatherData> {
  const cacheKey = getWeatherCacheKey(latitude, longitude);
  const forceRefresh = options?.forceRefresh === true;

  if (!forceRefresh) {
    const cached = readCachedWeather(cacheKey);
    if (cached) {
      return cached;
    }

    const existingInFlight = inFlightWeatherRequests.get(cacheKey);
    if (existingInFlight) {
      return existingInFlight;
    }
  }

  const requestPromise = (async () => {
    const url = `https://api.open-meteo.com/v1/forecast?latitude=${latitude}&longitude=${longitude}&hourly=temperature_2m,apparent_temperature,weather_code&daily=weather_code,temperature_2m_max,temperature_2m_min,apparent_temperature_max,apparent_temperature_min&timezone=auto&past_days=1&forecast_days=8`;

    const res = await fetch(url, {
      headers: { Accept: 'application/json' },
    });

    if (!res.ok) {
      throw new Error(`날씨 데이터를 불러오는데 실패했습니다. (HTTP ${res.status})`);
    }

    const raw: ForecastApiResponse = await res.json();
    const processed = processWeatherData(raw);
    writeCachedWeather(cacheKey, processed);
    return processed;
  })();

  if (!forceRefresh) {
    inFlightWeatherRequests.set(cacheKey, requestPromise);
  }

  try {
    return await requestPromise;
  } finally {
    if (inFlightWeatherRequests.get(cacheKey) === requestPromise) {
      inFlightWeatherRequests.delete(cacheKey);
    }
  }
}

/**
 * Open-Meteo API 응답의 hourly.time 배열에서 정확한 날짜+시각(0~23시) 인덱스를 탐색
 * (새벽 02:00 롤오버 시 전일 08/13/19시 날씨를 타임스탬프 접두사로 안전하게 역추적)
 */
export const findHourlyIndex = (times: string[], targetDateStr: string, hour: number): number => {
  const formattedHour = String(hour).padStart(2, '0');
  const targetIsoPrefix = `${targetDateStr}T${formattedHour}:00`;
  const index = times.findIndex((t) => t.startsWith(targetIsoPrefix));
  if (index !== -1) return index;

  // 1차 폴백: 동일 날짜의 첫 시간 기준 오프셋 탐색
  const datePrefix = `${targetDateStr}T`;
  const dateFirstIndex = times.findIndex((t) => t.startsWith(datePrefix));
  if (dateFirstIndex !== -1) {
    return Math.min(dateFirstIndex + hour, times.length - 1);
  }

  // 2차 폴백: 배열 범위 내 안전한 인덱스
  return 0;
};

/**
 * Open-Meteo Raw 응답에서 새벽 02:00 롤오버 기준 D-day의 08시, 13시, 19시 및 미래(D+1 ~ D+6) 일별 예보 추출
 */
export function processWeatherData(raw: ForecastApiResponse): ProcessedWeatherData {
  if (!raw?.hourly?.time?.length || !raw?.daily?.time?.length) {
    throw new Error('유효하지 않은 날씨 API 응답 형식입니다.');
  }

  const { hourly, daily } = raw;
  const now = new Date();

  // [새벽 02:00 롤오버 기준] 검색된 도시의 현지 타임존(raw.timezone) 기준 날짜·시각 산출
  const {
    actualDateStr: actualTodayStr,
    effectiveDateStr: todayStr,
    hour: currentHour,
  } = getEffectiveDateStringForTimeZone(now, raw.timezone);

  // 08:00, 13:00, 19:00 추출
  const targetSlots: TargetTimeSlot[] = ['08:00', '13:00', '19:00'];
  const timeSlotsResult: Partial<Record<TargetTimeSlot, TimeSlotWeatherItem>> = {};

  targetSlots.forEach((slot) => {
    const hourNumber = parseInt(slot.split(':')[0], 10);
    const matchedIndex = findHourlyIndex(hourly.time, todayStr, hourNumber);

    const temp = Math.round(hourly.temperature_2m[matchedIndex] ?? 15);
    const appTemp = Math.round(hourly.apparent_temperature[matchedIndex] ?? temp);
    const code = hourly.weather_code[matchedIndex] ?? 0;

    timeSlotsResult[slot] = {
      slot,
      timeString: slot,
      temperature: temp,
      apparentTemperature: appTemp,
      weatherCode: code,
      weatherLabel: getWeatherInterpretation(code).label,
    };
  });

  // 현재 시간(실시간)과 가장 일치하는 기온 계산
  const currentHourlyIndex = findHourlyIndex(hourly.time, actualTodayStr, currentHour);

  const currentTemp = Math.round(hourly.temperature_2m[currentHourlyIndex] ?? 16);
  const currentApparentTemp = Math.round(
    hourly.apparent_temperature[currentHourlyIndex] ?? currentTemp
  );
  const currentWeatherCode = hourly.weather_code[currentHourlyIndex] ?? 0;

  // 실시간 현재 시간 슬롯 추가
  timeSlotsResult['current'] = {
    slot: 'current',
    timeString: '현재',
    temperature: currentTemp,
    apparentTemperature: currentApparentTemp,
    weatherCode: currentWeatherCode,
    weatherLabel: getWeatherInterpretation(currentWeatherCode).label,
  };

  // D-day의 최고/최저 기온 계산
  const todayDailyIndex = daily.time.indexOf(todayStr);
  const todayMax = Math.round(
    todayDailyIndex !== -1 ? daily.temperature_2m_max[todayDailyIndex] ?? currentTemp : currentTemp
  );
  const todayMin = Math.round(
    todayDailyIndex !== -1 ? daily.temperature_2m_min[todayDailyIndex] ?? currentTemp : currentTemp
  );

  // 미래 6일간(D+1 ~ D+6) 일간 예보 생성 ('오늘' D-day는 주간 예보 카드에서 제외)
  const dayNames = ['일', '월', '화', '수', '목', '금', '토'];
  const futureIndices: number[] = [];
  
  daily.time.forEach((dateStr, idx) => {
    // D-day보다 미래인 날짜만 D+1 ~ D+6에 포함
    if (dateStr > todayStr && futureIndices.length < 6) {
      futureIndices.push(idx);
    }
  });

  const dailyForecast: DailyForecastItem[] = futureIndices.map((idx) => {
    const dateStr = daily.time[idx];
    const weekdayIndex = getWeekdayIndexFromIsoDate(dateStr);
    const dayName = `${dayNames[weekdayIndex]}요일`;
    const code = daily.weather_code[idx] ?? 0;
    const tempMax = Math.round(daily.temperature_2m_max[idx] ?? 20);
    const tempMin = Math.round(daily.temperature_2m_min[idx] ?? 10);
    const rawAppMax = daily.apparent_temperature_max?.[idx];
    const rawAppMin = daily.apparent_temperature_min?.[idx];
    const apparentTempMax = (typeof rawAppMax === 'number' && !isNaN(rawAppMax)) ? Math.round(rawAppMax) : tempMax;
    const apparentTempMin = (typeof rawAppMin === 'number' && !isNaN(rawAppMin)) ? Math.round(rawAppMin) : tempMin;

    return {
      date: dateStr,
      dayName,
      weatherCode: code,
      weatherLabel: getWeatherInterpretation(code).label,
      tempMax,
      tempMin,
      apparentTempMax,
      apparentTempMin,
    };
  });

  const parsedEffectiveDay = parseInt(todayStr.split('-')[2] ?? '', 10);

  return {
    currentTemp,
    currentApparentTemp,
    currentWeatherCode,
    currentWeatherLabel: getWeatherInterpretation(currentWeatherCode).label,
    todayMax,
    todayMin,
    timeSlots: timeSlotsResult as Record<TargetTimeSlot, TimeSlotWeatherItem>,
    dailyForecast,
    timezone: raw.timezone,
    effectiveDate: todayStr,
    effectiveDayNumber: Number.isNaN(parsedEffectiveDay) ? undefined : parsedEffectiveDay,
    currentIsDay: currentHour >= 6 && currentHour < 19,
    fetchedHour: currentHour,
  };
}
