# 旧业务层依赖与移除状态

```text
App.tsx ── useAgentTasks ── execution/domain, storage, workflow, view ── phase04/model
   ├── CanvasWorkspace ── agent/mock 类型及旧 Canvas localStorage
   ├── Phase04 ── phase04/model、execution/legacy、旧 Workflow localStorage
   ├── AgentWorkspace ── agent/mock 类型、useAiTaskManager
   └── Data React state ── 旧 Project / Asset / Review / Export localStorage
```

当前未删除旧业务文件；`src/assets/repository.ts` 的旧迁移和写入函数仍存在，测试直接依赖它；它未被当前 UI 引用。`agent/mock.ts`、`execution/storage.ts`、`phase04/model.ts` 等仍被运行时代码或测试引用。原先添加的临时 Legacy Guard 已撤销，未把无替代的页面伪装成已退役。旧 Key 不迁移、不自动清理；开发 Reset 白名单仍保留。

旧文件仍有有效调用方，不能报告旧业务层已删除。当前 UI 的旧读写与新服务数据库尚未统一；没有引入双写逻辑，但两套业务实现仍并存。
