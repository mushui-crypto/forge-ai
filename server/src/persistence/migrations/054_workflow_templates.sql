CREATE TABLE workflow_templates (
  template_id TEXT PRIMARY KEY,
  owner_user_id TEXT NULL REFERENCES identity_users(id) ON DELETE CASCADE,
  scope TEXT NOT NULL CHECK (scope IN ('builtin', 'user')),
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  category TEXT NOT NULL DEFAULT 'custom',
  genre_presets_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  definition_snapshot JSONB NOT NULL,
  registry_version TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  archived_at TIMESTAMPTZ NULL,
  CONSTRAINT workflow_templates_builtin_owner CHECK (scope <> 'builtin' OR owner_user_id IS NULL),
  CONSTRAINT workflow_templates_user_owner CHECK (scope <> 'user' OR owner_user_id IS NOT NULL)
);
CREATE INDEX workflow_templates_scope_archived_idx ON workflow_templates(scope, archived_at);
CREATE INDEX workflow_templates_owner_archived_idx ON workflow_templates(owner_user_id, archived_at);
INSERT INTO workflow_templates(template_id,scope,name,description,category,genre_presets_json,definition_snapshot,registry_version)
VALUES
('builtin-character-illustration','builtin','角色立绘','生成角色三视图与立绘的游戏创作模板','character', '[{"id":"anime-card","label":"二次元卡牌","description":"高精度二次元卡牌视觉","promptSuffix":"二次元卡牌游戏风格，精致立绘，清晰轮廓，华丽细节","recommendedSize":"1024x1024"},{"id":"fantasy-rpg","label":"奇幻 RPG","description":"史诗奇幻角色与装备视觉","promptSuffix":"奇幻 RPG 游戏风格，史诗感，材质细节丰富，戏剧化光影","recommendedSize":"1024x1024"},{"id":"chibi-casual","label":"Q版休闲","description":"轻松可爱的 Q 版游戏视觉","promptSuffix":"Q版休闲游戏风格，圆润可爱，明亮配色，亲和表情","recommendedSize":"1024x1024"},{"id":"pixel-indie","label":"像素独立","description":"复古像素独立游戏视觉","promptSuffix":"像素独立游戏风格，清晰像素块，复古调色，有限色板","recommendedSize":"1024x1024"}]'::jsonb,
'{"schemaVersion":2,"id":"builtin-character-illustration","projectId":"builtin","revision":1,"name":"角色立绘","createdAt":"2026-01-01T00:00:00.000Z","nodes":[{"id":"prompt","type":"asset.text@1","name":"角色提示词","parameters":{"text":"年轻女性奇幻冒险者，正面、侧面、背面三视图，完整立绘"},"nodeSchemaVersion":1,"registryVersion":"forge-workflow-b01-v1","inputs":[],"outputs":[{"id":"text","name":"text","direction":"output","dataType":"text@1","required":false}]},{"id":"image","type":"ai.image.generate@1","name":"角色图像","parameters":{"model":"default"},"nodeSchemaVersion":1,"registryVersion":"forge-workflow-b01-v1","inputs":[{"id":"prompt","name":"prompt","direction":"input","dataType":"text@1","required":true}],"outputs":[{"id":"image","name":"image","direction":"output","dataType":"material.image@1","required":false}]}],"edges":[{"id":"prompt-to-image","from":{"nodeId":"prompt","portId":"text"},"to":{"nodeId":"image","portId":"prompt"},"relationType":"data"}]}', 'forge-workflow-b01-v1'),
('builtin-prop-concept','builtin','道具概念图','生成游戏道具与装备概念图的创作模板','prop', '[{"id":"anime-card","label":"二次元卡牌","description":"高精度二次元卡牌视觉","promptSuffix":"二次元卡牌游戏风格，精致立绘，清晰轮廓，华丽细节","recommendedSize":"1024x1024"},{"id":"fantasy-rpg","label":"奇幻 RPG","description":"史诗奇幻角色与装备视觉","promptSuffix":"奇幻 RPG 游戏风格，史诗感，材质细节丰富，戏剧化光影","recommendedSize":"1024x1024"},{"id":"chibi-casual","label":"Q版休闲","description":"轻松可爱的 Q 版游戏视觉","promptSuffix":"Q版休闲游戏风格，圆润可爱，明亮配色，亲和表情","recommendedSize":"1024x1024"},{"id":"pixel-indie","label":"像素独立","description":"复古像素独立游戏视觉","promptSuffix":"像素独立游戏风格，清晰像素块，复古调色，有限色板","recommendedSize":"1024x1024"}]'::jsonb,
'{"schemaVersion":2,"id":"builtin-prop-concept","projectId":"builtin","revision":1,"name":"道具概念图","createdAt":"2026-01-01T00:00:00.000Z","nodes":[{"id":"prompt","type":"asset.text@1","name":"道具提示词","parameters":{"text":"古代遗迹中的传奇长剑，材质、结构与细节展示，游戏道具概念图"},"nodeSchemaVersion":1,"registryVersion":"forge-workflow-b01-v1","inputs":[],"outputs":[{"id":"text","name":"text","direction":"output","dataType":"text@1","required":false}]},{"id":"image","type":"ai.image.generate@1","name":"道具图像","parameters":{"model":"default"},"nodeSchemaVersion":1,"registryVersion":"forge-workflow-b01-v1","inputs":[{"id":"prompt","name":"prompt","direction":"input","dataType":"text@1","required":true}],"outputs":[{"id":"image","name":"image","direction":"output","dataType":"material.image@1","required":false}]}],"edges":[{"id":"prompt-to-image","from":{"nodeId":"prompt","portId":"text"},"to":{"nodeId":"image","portId":"prompt"},"relationType":"data"}]}', 'forge-workflow-b01-v1')
ON CONFLICT (template_id) DO NOTHING;
