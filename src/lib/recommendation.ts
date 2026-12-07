import { OutfitRuleStep, OutfitSelection } from '@/types/outfit';
import { OutfitLog, UserGender } from '@/types/database';
import { filterItemsByGender } from '@/lib/gender';
import { getSpectrumOutfitOptions, isInnerClothingItem } from '@/lib/itemPicker';
import { parseOuterItems } from '@/lib/dataMigration';

export interface RecommendationWeights {
  mode: 'rule_only' | 'guest_weighted' | 'personal_weighted';
  w_personal: number;
  w_guest: number;
  w_rule: number;
  personalCount: number;
  guestCount: number;
  totalCount: number;
  includeGuestData: boolean;
  description: string;
}

export interface CalculatedOutfitOptions {
  options: {
    outer: string[];
    top: string[];
    bottom: string[];
    items: string[];
  };
  defaults: OutfitSelection;
  weights: RecommendationWeights;
}

/**
 * 기온 및 체감 점수(-5 ~ +5) 기반 착용 적합도 점수 환산 (0 ~ 5점)
 * 편차가 0일 때 5점 만점, ±5도일 때 0점
 */
function getSuitabilityScore(score: number): number {
  return Math.max(0, 5 - Math.abs(score));
}

function isSameUserName(logUserName: string | undefined, currentUser: string): boolean {
  if (!logUserName || !currentUser) return false;
  if (logUserName === currentUser) return true;
  return (
    (currentUser === '레이' && logUserName === 'Ray') ||
    (currentUser === 'Ray' && logUserName === '레이')
  );
}

interface CategoryGroupStats {
  sum: number;
  count: number;
}

/**
 * 특정 로그 그룹을 1회 순회해 카테고리 내 모든 아이템의 적합도 합계·착용 횟수를 Map으로 사전 집계
 */
function buildCategoryStatsMap(
  category: 'outer' | 'top' | 'bottom' | 'item',
  logs: OutfitLog[],
  parsedOutersMap?: WeakMap<OutfitLog, string[]>
): Map<string, CategoryGroupStats> {
  const stats = new Map<string, CategoryGroupStats>();

  for (const log of logs) {
    const suitability = getSuitabilityScore(log.score);
    let logItems: string[];

    if (category === 'outer') {
      let outerItems = parsedOutersMap?.get(log);
      if (!outerItems) {
        outerItems = parseOuterItems(log.selected_outer);
        parsedOutersMap?.set(log, outerItems);
      }
      logItems = outerItems.length === 0 ? ['없음'] : outerItems;
    } else if (category === 'top') {
      logItems = Array.isArray(log.selected_top)
        ? log.selected_top
        : log.selected_top
        ? [log.selected_top]
        : [];
    } else if (category === 'bottom') {
      logItems = Array.isArray(log.selected_bottom)
        ? log.selected_bottom
        : log.selected_bottom
        ? [log.selected_bottom]
        : [];
    } else {
      logItems = log.selected_items || [];
    }

    const seenInLog = new Set<string>();
    for (const name of logItems) {
      if (!name || seenInLog.has(name)) continue;
      seenInLog.add(name);
      const prev = stats.get(name);
      if (prev) {
        prev.sum += suitability;
        prev.count += 1;
      } else {
        stats.set(name, { sum: suitability, count: 1 });
      }
    }
  }

  return stats;
}

/**
 * 데이터 오염 방지 및 개인화 가중치 기반 동적 복장 추천 엔진
 *
 * [가중치 산출 원칙]
 * 1. 평가 0건: 기본 추천 100%
 * 2. 개인 평가 1건 이상: 개인 평가 최우선 (내 평가 70~80% + 누적/기본 반영)
 * 3. 누적 평가 1건 이상: 게스트/전체 누적 평가 반영 (누적 평가 75% + 기본 25%)
 */
export function calculateWeightedRecommendations(
  rule: OutfitRuleStep,
  allLogs: OutfitLog[],
  targetTemp: number,
  currentUser: string,
  isLoggedIn: boolean,
  gender: UserGender = 'male',
  includeGuestData: boolean = false
): CalculatedOutfitOptions {
  // 1. 스펙트럼 기반 기본 후보 목록 (추천 중심 위/아래 3개씩 총 7개 + 5도/0도 미만 이너 전면 배치)
  const spectrumOptions = getSpectrumOutfitOptions(targetTemp, gender);
  const rawOuter = spectrumOptions.outer;
  const rawTop = spectrumOptions.top;
  const rawBottom = spectrumOptions.bottom;
  const rawItems = spectrumOptions.items;

  // 성별 필터링 적용된 대표 추천 기본값
  const filteredRecOuter = filterItemsByGender([rule.recommend.outer], gender)[0] || (rawOuter[0] || '없음');
  const filteredRecTop = filterItemsByGender(rule.recommend.top, gender);
  const filteredRecBottom = filterItemsByGender(rule.recommend.bottom, gender);
  const filteredRecItems = filterItemsByGender(rule.recommend.item, gender);

  const isColdWeather = targetTemp < 5;

  let fallbackTop: string[];
  let fallbackBottom: string[];

  if (isColdWeather) {
    // 5°C 미만: 보온성 확보를 위해 이너 + 본의류 중복 기본 추천 (-15°C 이하 이중 이너 포함)
    const innerTop = filteredRecTop.filter(isInnerClothingItem);
    const nonInnerTop = filteredRecTop.filter((i) => !isInnerClothingItem(i));
    const topInnerItems = innerTop.length > 0 ? innerTop : [targetTemp < 0 ? '기모 내의/히트텍' : '얇은 내의/히트텍'];
    const mainTopItem = nonInnerTop[0] || (filteredRecTop[0] || rawTop[0] || '기본 긴팔');
    fallbackTop = [...topInnerItems, mainTopItem];

    const innerBottom = filteredRecBottom.filter(isInnerClothingItem);
    const nonInnerBottom = filteredRecBottom.filter((i) => !isInnerClothingItem(i));
    const btmInnerItems = innerBottom.length > 0 ? innerBottom : [targetTemp < 0 ? '기모 하의 내의' : '얇은 하의 내의'];
    const mainBtmItem = nonInnerBottom[0] || (filteredRecBottom[0] || rawBottom[0] || '기본 긴바지');
    fallbackBottom = [...btmInnerItems, mainBtmItem];
  } else {
    // 5°C 이상: 이너 제외, 본의류만 단독 선택
    const nonInnerRecTop = filteredRecTop.filter((i) => !isInnerClothingItem(i));
    const nonInnerRecBottom = filteredRecBottom.filter((i) => !isInnerClothingItem(i));
    fallbackTop = nonInnerRecTop.length > 0 ? nonInnerRecTop : (filteredRecTop.length > 0 ? filteredRecTop : [rawTop[0] || '기본 반팔']);
    fallbackBottom = nonInnerRecBottom.length > 0 ? nonInnerRecBottom : (filteredRecBottom.length > 0 ? filteredRecBottom : [rawBottom[0] || '기본 긴바지']);
  }

  const fallbackDefaults: OutfitSelection = {
    outer: filteredRecOuter && filteredRecOuter !== '없음' ? [filteredRecOuter] : [],
    top: fallbackTop,
    bottom: fallbackBottom,
    items: filteredRecItems,
  };

  // 2. 현재 기온(±2.5°C)과 매칭되는 로그 추출
  const tempTolerance = 2.5;
  const matchedLogs = allLogs.filter(
    (log) => Math.abs(log.target_temp - targetTemp) <= tempTolerance
  );

  // 3. 개인 평가와 게스트 평가 분리
  const isPersonalLog = (log: OutfitLog) =>
    Boolean(
      isLoggedIn &&
      currentUser &&
      currentUser !== '게스트' &&
      isSameUserName(log.user_name, currentUser)
    );

  const personalLogs = matchedLogs.filter(isPersonalLog);
  const guestLogs = matchedLogs.filter((log) => !isPersonalLog(log));

  const personalCount = personalLogs.length;
  const guestCount = guestLogs.length;
  const totalCount = matchedLogs.length;

  // 4. 가중치 결정
  // - 개인화 데이터: 최대 10개(80%)까지 증가, 그 이후로는 반영율 고정 (1개: 10% ~ 10개: 80%)
  // - 게스트 데이터 반영 버튼 활성화 시:
  //   * 개인화 0개일 때: 게스트 40%, 기본 추천 60%
  //   * 개인화 10개 이상일 때: 개인화 60%, 게스트 20%, 기본 추천 20%
  //   * 개인화가 늘어날수록 게스트 데이터는 순차적으로 2%씩 감소 (40% -> 20%)
  let w_personal = 0;
  let w_guest = 0;
  let w_rule = 1.0;
  let mode: RecommendationWeights['mode'] = 'rule_only';
  let description = '기본 룰셋 100% 적용';

  const clampedPersonal = Math.min(10, Math.max(0, personalCount));

  if (includeGuestData) {
    if (clampedPersonal === 0) {
      w_personal = 0;
      w_guest = guestCount > 0 ? 0.40 : 0;
      w_rule = Math.round((1.0 - w_guest) * 100) / 100;

      if (guestCount > 0) {
        mode = 'guest_weighted';
        description = `전체 사용자 의견 반영 (의견 ${guestCount}건 반영)`;
      } else {
        mode = 'rule_only';
        description = '표준 기온별 기본 추천';
      }
    } else {
      // 1개 = 10%, 10개 = 60%
      w_personal = Math.round((10 + ((clampedPersonal - 1) * 50) / 9)) / 100;
      // 게스트 데이터: 40%에서 개인화 데이터 1개당 2%씩 순차 감소하여 10개일 때 20%
      const targetGuestRate = Math.round((40 - clampedPersonal * 2)) / 100;
      w_guest = guestCount > 0 ? targetGuestRate : 0;
      w_rule = Math.round((1.0 - w_personal - w_guest) * 100) / 100;

      mode = 'personal_weighted';
      description = guestCount > 0
        ? `내 체감 기록(${personalCount}건)과 전체 사용자 의견이 반영된 맞춤 복장`
        : `내 체감 기록(${personalCount}건)이 반영된 맞춤 복장`;
    }
  } else {
    // 게스트 데이터 미반영 (기본 모드)
    if (clampedPersonal === 0) {
      mode = 'rule_only';
      w_personal = 0;
      w_guest = 0;
      w_rule = 1.0;
      description = '표준 기온별 기본 추천';
    } else {
      mode = 'personal_weighted';
      // 1개 = 10%, 10개 = 80% (최대 10개 80% 상한)
      w_personal = Math.round((10 + ((clampedPersonal - 1) * 70) / 9)) / 100;
      w_guest = 0;
      w_rule = Math.round((1.0 - w_personal) * 100) / 100;
      description = `내 체감 기록(${personalCount}건)이 반영된 맞춤 복장`;
    }
  }

  const weights: RecommendationWeights = {
    mode,
    w_personal,
    w_guest,
    w_rule,
    personalCount,
    guestCount,
    totalCount,
    includeGuestData,
    description,
  };

  // 평가가 전혀 없는 경우 즉시 룰셋 기본값 반환
  if (w_rule === 1.0) {
    return {
      options: {
        outer: rawOuter,
        top: rawTop,
        bottom: rawBottom,
        items: rawItems,
      },
      defaults: fallbackDefaults,
      weights,
    };
  }

  // 5. 카테고리별 종합 점수 산출 및 랭킹 정렬 함수 (로그 1회 순회 Map 사전 집계)
  const parsedOutersMap = new WeakMap<OutfitLog, string[]>();
  const scoreAndRankCategory = (
    candidateList: string[],
    recommendList: string[],
    category: 'outer' | 'top' | 'bottom' | 'item'
  ): {
    rankedOptions: string[];
    topItem: string;
    pStats: Map<string, CategoryGroupStats>;
    gStats: Map<string, CategoryGroupStats>;
  } => {
    const pStats = buildCategoryStatsMap(category, personalLogs, parsedOutersMap);
    const gStats = includeGuestData
      ? buildCategoryStatsMap(category, guestLogs, parsedOutersMap)
      : new Map<string, CategoryGroupStats>();

    const loggedItems: string[] = [];
    pStats.forEach((_, name) => {
      if (name !== '없음') loggedItems.push(name);
    });
    if (includeGuestData) {
      gStats.forEach((_, name) => {
        if (name !== '없음') loggedItems.push(name);
      });
    }

    const validLoggedItems = filterItemsByGender(loggedItems, gender);
    const allCandidateSet = new Set<string>([...candidateList, ...recommendList, ...validLoggedItems]);
    const recommendSet = new Set<string>(recommendList);
    const candidateSet = new Set<string>(candidateList);
    const items = Array.from(allCandidateSet);

    const scoredItems = items.map((item) => {
      // 1) 룰셋 사전 베이스라인 점수 (대표 추천: 3.1, 일반 후보: 2.8, 그 외: 2.3)
      const ruleScore = recommendSet.has(item) ? 3.1 : candidateSet.has(item) ? 2.8 : 2.3;

      // 2) 개인 평가 점수
      // - 착용 기록이 있는 경우: avgScore(0~5점) + 만족(3.5점 이상) 시 실측 우대 보너스
      // - 착용 기록이 없는 경우: ruleScore를 중립 기본값으로 사용하여 미검증 일반 후보가 검증된 아이템을 역전하지 않도록 방어
      const pStat = pStats.get(item);
      const pCount = pStat?.count ?? 0;
      const pAvg = pCount > 0 && pStat ? pStat.sum / pCount : 0;
      const personalScore =
        pCount > 0
          ? pAvg + (pAvg >= 3.5 ? Math.min(0.9, 0.5 + pCount * 0.1) : 0)
          : ruleScore;

      // 3) 게스트/누적 평가 점수
      const gStat = gStats.get(item);
      const gCount = gStat?.count ?? 0;
      const gAvg = gCount > 0 && gStat ? gStat.sum / gCount : 0;
      const guestScore =
        gCount > 0
          ? gAvg + (gAvg >= 3.5 ? Math.min(0.9, 0.5 + gCount * 0.1) : 0)
          : ruleScore;

      // 4) 가중 종합 점수
      const finalScore =
        w_personal * personalScore + w_guest * guestScore + w_rule * ruleScore;

      return { item, finalScore, count: pCount + gCount };
    });

    // 점수 높은 순 정렬
    scoredItems.sort((a, b) => b.finalScore - a.finalScore);

    const rankedOptions = scoredItems.map((s) => s.item);
    const topItem = rankedOptions[0] || (recommendList[0] || candidateList[0]);

    return { rankedOptions, topItem, pStats, gStats };
  };

  const outerResult = scoreAndRankCategory(rawOuter, [filteredRecOuter], 'outer');
  const topResult = scoreAndRankCategory(rawTop, filteredRecTop, 'top');
  const bottomResult = scoreAndRankCategory(rawBottom, filteredRecBottom, 'bottom');
  const itemResult = scoreAndRankCategory(rawItems, filteredRecItems, 'item');

  // 외투 1위 결정 ('없음' 기본 추천 시 실측 고평가가 없으면 rank 1이 자연스럽게 '없음' 유지)
  const bestOuter = outerResult.topItem;

  const bestMainTop = topResult.rankedOptions.find((i) => !isInnerClothingItem(i)) || topResult.topItem;
  const bestMainBottom = bottomResult.rankedOptions.find((i) => !isInnerClothingItem(i)) || bottomResult.topItem;

  // 특정 이너 아이템이 실제 평가 기록에서 높은 만족도(avgScore >= 3.5)를 받았는지 확인
  const hasHighRatedInner = (item: string, category: 'top' | 'bottom') => {
    const result = category === 'top' ? topResult : bottomResult;
    const pStat = result.pStats.get(item);
    const gStat = includeGuestData ? result.gStats.get(item) : undefined;
    const total = (pStat?.count ?? 0) + (gStat?.count ?? 0);
    if (total === 0) return false;
    const avg = ((pStat?.sum ?? 0) + (gStat?.sum ?? 0)) / total;
    return avg >= 3.5;
  };

  let finalTop: string[];
  let finalBottom: string[];

  if (isColdWeather) {
    // 5°C 미만: 평가 순위가 가장 높은 이너 아이템을 찾아 본의류와 함께 중복 선택
    const recInnerTops = filteredRecTop.filter(isInnerClothingItem);
    const bestInnerTop = topResult.rankedOptions.find(isInnerClothingItem) || (targetTemp < 0 ? '기모 내의/히트텍' : '얇은 내의/히트텍');
    if (recInnerTops.length >= 2) {
      finalTop = [...recInnerTops, bestMainTop];
    } else {
      finalTop = [bestInnerTop, bestMainTop];
    }

    const bestInnerBottom = bottomResult.rankedOptions.find(isInnerClothingItem) || (targetTemp < 0 ? '기모 하의 내의' : '얇은 하의 내의');
    finalBottom = [bestInnerBottom, bestMainBottom];
  } else if (targetTemp < 10) {
    // 5°C ~ 9°C (초겨울): 기본은 본의류 단독 선택하되, 사용자가 직접 이너를 착용하고 높은 만족도(>= 3.5)를 기록한 경우에만 이너 병행 추천
    const verifiedInnerTop = topResult.rankedOptions.find((i) => isInnerClothingItem(i) && hasHighRatedInner(i, 'top'));
    finalTop = verifiedInnerTop ? [verifiedInnerTop, bestMainTop] : [bestMainTop];

    const verifiedInnerBottom = bottomResult.rankedOptions.find((i) => isInnerClothingItem(i) && hasHighRatedInner(i, 'bottom'));
    finalBottom = verifiedInnerBottom ? [verifiedInnerBottom, bestMainBottom] : [bestMainBottom];
  } else {
    finalTop = [bestMainTop];
    finalBottom = [bestMainBottom];
  }

  // 소품: 평가 로그에서 만족도(avgScore >= 3.0)가 높은 소품이 있으면 우선 포함, 없으면 기본 추천 소품 유지
  const highRatedItems = itemResult.rankedOptions.filter((item) => {
    const pStat = itemResult.pStats.get(item);
    const gStat = includeGuestData ? itemResult.gStats.get(item) : undefined;
    const total = (pStat?.count ?? 0) + (gStat?.count ?? 0);
    if (total === 0) return false;
    const avgScore = ((pStat?.sum ?? 0) + (gStat?.sum ?? 0)) / total;
    return avgScore >= 3.0;
  });

  const bestItems = highRatedItems.length > 0 ? highRatedItems : filteredRecItems;

  return {
    options: {
      outer: rawOuter,
      top: rawTop,
      bottom: rawBottom,
      items: rawItems,
    },
    defaults: {
      outer: bestOuter && bestOuter !== '없음' ? [bestOuter] : [],
      top: finalTop,
      bottom: finalBottom,
      items: bestItems,
    },
    weights,
  };
}
