-- ============================================================
-- KPI 管家 - SQLite 建表语句
-- 基于《管理者绩效方案--考核表》数据结构
-- ============================================================

PRAGMA foreign_keys = ON;

-- 1. 被考核人
CREATE TABLE persons (
    id              TEXT PRIMARY KEY,
    name            TEXT NOT NULL,
    department_name TEXT NOT NULL,
    position        TEXT,
    evaluator       TEXT,
    is_active       INTEGER DEFAULT 1,
    created_at      TEXT DEFAULT (datetime('now','localtime')),
    updated_at      TEXT DEFAULT (datetime('now','localtime'))
);

-- 2. KPI 分类（关键工作项：财务指标/运营指标/组织指标/负面绩效清单等）
CREATE TABLE kpi_categories (
    id          TEXT PRIMARY KEY,
    name        TEXT NOT NULL,
    sort_order  INTEGER DEFAULT 0,
    is_negative INTEGER DEFAULT 0,   -- 是否负面绩效清单
    is_bonus    INTEGER DEFAULT 0,   -- 是否加分项/优秀指标
    created_at  TEXT DEFAULT (datetime('now','localtime'))
);

-- 3. KPI 模板（固定部分，跨月复用）
CREATE TABLE kpi_templates (
    id             TEXT PRIMARY KEY,
    person_id      TEXT NOT NULL REFERENCES persons(id) ON DELETE CASCADE,
    category_id    TEXT NOT NULL REFERENCES kpi_categories(id),
    name           TEXT NOT NULL,
    explanation    TEXT,
    indicator_type TEXT NOT NULL,     -- 关键/优秀/基本/负面
    is_fixed       INTEGER DEFAULT 1, -- 1=每月自动生成, 0=一次性弹性
    sort_order     INTEGER DEFAULT 0,
    created_at     TEXT DEFAULT (datetime('now','localtime')),
    updated_at     TEXT DEFAULT (datetime('now','localtime'))
);
CREATE INDEX idx_templates_person ON kpi_templates(person_id);

-- 4. 月度 KPI 实例（核心表）
CREATE TABLE monthly_kpis (
    id                  TEXT PRIMARY KEY,
    person_id           TEXT NOT NULL REFERENCES persons(id) ON DELETE CASCADE,
    year                INTEGER NOT NULL,
    month               INTEGER NOT NULL CHECK(month BETWEEN 1 AND 12),
    template_id         TEXT REFERENCES kpi_templates(id),
    category_id         TEXT NOT NULL REFERENCES kpi_categories(id),
    name                TEXT NOT NULL,
    explanation         TEXT,
    target_value        TEXT,          -- 支持数值/文本/多条件
    actual_value        TEXT,
    score_weight        REAL,          -- null表示不计分
    scoring_rule_type   TEXT,          -- achievement_rate/cut_score/capped/text_only/bonus
    scoring_rule_params TEXT,          -- JSON参数
    scoring_rule_text   TEXT,          -- 原始计分规则文本
    source_type         TEXT DEFAULT 'template',  -- template/custom/import
    is_active           INTEGER DEFAULT 1,
    sort_order          INTEGER DEFAULT 0,
    created_at          TEXT DEFAULT (datetime('now','localtime')),
    updated_at          TEXT DEFAULT (datetime('now','localtime'))
);
CREATE INDEX idx_monthly_person ON monthly_kpis(person_id, year, month);
CREATE INDEX idx_monthly_category ON monthly_kpis(category_id);
CREATE INDEX idx_monthly_template ON monthly_kpis(template_id);

-- 5. 月度评分
CREATE TABLE monthly_scores (
    id                TEXT PRIMARY KEY,
    monthly_kpi_id    TEXT NOT NULL UNIQUE REFERENCES monthly_kpis(id) ON DELETE CASCADE,
    self_description  TEXT,            -- 员工自述达成
    self_score        REAL,            -- 自评
    supervisor_score  REAL,            -- 上级评分
    supervisor_review TEXT,            -- 上级复核意见
    calculated_score  REAL,            -- 系统自动计算的客观分
    updated_at        TEXT DEFAULT (datetime('now','localtime'))
);

-- 6. 月度汇总
CREATE TABLE monthly_summaries (
    id                TEXT PRIMARY KEY,
    person_id         TEXT NOT NULL REFERENCES persons(id) ON DELETE CASCADE,
    year              INTEGER NOT NULL,
    month             INTEGER NOT NULL CHECK(month BETWEEN 1 AND 12),
    total_base_score  REAL,            -- 基础分合计
    total_bonus_score REAL,            -- 加分合计
    penalty_score     REAL,            -- 扣分合计
    final_score       REAL,            -- 最终得分
    interview_notes   TEXT,            -- 绩效面谈记录
    status            TEXT DEFAULT 'draft',  -- draft/submitted/reviewed/approved
    created_at        TEXT DEFAULT (datetime('now','localtime')),
    updated_at        TEXT DEFAULT (datetime('now','localtime')),
    UNIQUE(person_id, year, month)
);

-- 7. 审核建议
CREATE TABLE audit_reviews (
    id                   TEXT PRIMARY KEY,
    person_id            TEXT NOT NULL REFERENCES persons(id) ON DELETE CASCADE,
    year                 INTEGER NOT NULL,
    month                INTEGER NOT NULL CHECK(month BETWEEN 1 AND 12),
    reviewer             TEXT,
    rationality          TEXT,         -- 合理性
    completeness         TEXT,         -- 完整性
    truthfulness         TEXT,         -- 真实性
    report_feedback      TEXT,         -- 汇报反馈
    report_requirements  TEXT,         -- 汇报要求
    created_at           TEXT DEFAULT (datetime('now','localtime')),
    UNIQUE(person_id, year, month)
);

-- 8. 执行人关联
CREATE TABLE kpi_executors (
    id              TEXT PRIMARY KEY,
    monthly_kpi_id  TEXT NOT NULL REFERENCES monthly_kpis(id) ON DELETE CASCADE,
    executor_name   TEXT NOT NULL,
    UNIQUE(monthly_kpi_id, executor_name)
);

-- 9. 周工作计划与目标追踪
CREATE TABLE weekly_plans (
    id               TEXT PRIMARY KEY,
    monthly_kpi_id   TEXT NOT NULL REFERENCES monthly_kpis(id) ON DELETE CASCADE,
    year             INTEGER NOT NULL,
    month            INTEGER NOT NULL CHECK(month BETWEEN 1 AND 12),
    week_number      INTEGER NOT NULL CHECK(week_number BETWEEN 1 AND 5),
    action_plan      TEXT NOT NULL,          -- 行动计划
    target_indicator TEXT,                   -- 周目标指标
    target_value     TEXT,                   -- 周目标值
    actual_result    TEXT,                   -- 实际达成
    progress_percent INTEGER DEFAULT 0 CHECK(progress_percent BETWEEN 0 AND 100),
    status           TEXT DEFAULT 'not_started' CHECK(status IN ('not_started','in_progress','completed','blocked')),
    notes            TEXT,                   -- 备注
    sort_order       INTEGER DEFAULT 0,
    created_at       TEXT DEFAULT (datetime('now','localtime')),
    updated_at       TEXT DEFAULT (datetime('now','localtime'))
);
CREATE INDEX idx_weekly_kpi ON weekly_plans(monthly_kpi_id);
CREATE INDEX idx_weekly_ymw ON weekly_plans(year, month, week_number);

-- ============================================================
-- 初始数据
-- ============================================================

-- 被考核人
INSERT INTO persons (id, name, department_name, position, evaluator) VALUES
('p001', '黄宇',   '行政服务',    '行政部负责人',           '张博栋'),
('p002', '谢卓亭', '公共关系',    '公关部负责人',           '张博栋'),
('p003', '王洪',   '数字化服务',  '数字化服务中心负责人',    '张博栋'),
('p004', '卢红玉', '新业务HRBP',  'HRBP',                   '张博栋');

-- KPI 分类
INSERT INTO kpi_categories (id, name, sort_order, is_negative, is_bonus) VALUES
('cat01', '财务指标',     1, 0, 0),
('cat02', '运营指标',     2, 0, 0),
('cat03', '组织指标',     3, 0, 0),
('cat04', '优秀指标',     4, 0, 1),
('cat05', '负面绩效清单', 5, 1, 0),
('cat06', '其他要求',     6, 0, 0);
