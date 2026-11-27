-- Migration: Bidirectional Sync between temperature_evaluations and outfit_logs
-- File: supabase/migrations/sync_evaluations_with_outfit_logs.sql
-- [DEPRECATED / SUPERSEDED]
-- 본 마이그레이션은 20261127_harden_triggers_and_admin_rbac.sql 로 대체되었습니다.
-- 실수로 재실행되어도 다중 행 수정/삭제가 복원되지 않도록 ID 단일 일치 정의로 안전화되어 있습니다.

-- 1. DELETE 트리거: ID 정확 일치(WHERE id = OLD.id)만 삭제
CREATE OR REPLACE FUNCTION public.sync_temp_eval_delete_to_outfit_logs()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    DELETE FROM public.outfit_logs
    WHERE id = OLD.id;
    RETURN OLD;
END;
$$;

DROP TRIGGER IF EXISTS trg_temp_eval_delete ON public.temperature_evaluations;
CREATE TRIGGER trg_temp_eval_delete
AFTER DELETE ON public.temperature_evaluations
FOR EACH ROW
EXECUTE FUNCTION public.sync_temp_eval_delete_to_outfit_logs();

-- 2. UPDATE 트리거: ID 정확 일치(WHERE id = NEW.id)만 동기화 갱신
CREATE OR REPLACE FUNCTION public.sync_temp_eval_update_to_outfit_logs()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    UPDATE public.outfit_logs
    SET
        target_temp = NEW.target_temp,
        apparent_temp = NEW.apparent_temp,
        score = NEW.score,
        condition = NEW.condition,
        memo = NEW.memo,
        selected_outer = NEW.selected_outer,
        selected_top = NEW.selected_top,
        selected_bottom = NEW.selected_bottom,
        selected_items = NEW.selected_items,
        gender = COALESCE(NEW.gender, gender),
        total_insulation_score = COALESCE(NEW.total_insulation_score, total_insulation_score)
    WHERE id = NEW.id;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_temp_eval_update ON public.temperature_evaluations;
CREATE TRIGGER trg_temp_eval_update
AFTER UPDATE ON public.temperature_evaluations
FOR EACH ROW
EXECUTE FUNCTION public.sync_temp_eval_update_to_outfit_logs();

-- 3. [비활성화됨] 과거 일회성 정리 쿼리 (재실행 금지 - 데이터 손실 방지용 주석 처리)
-- DELETE FROM public.outfit_logs
-- WHERE user_name = '레이'
--   AND target_temp = 3.0;

-- 4. PostgREST 스키마 리로드
NOTIFY pgrst, 'reload schema';
