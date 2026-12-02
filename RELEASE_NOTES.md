# 旅行大肥鱼 0.8.15

正式版本产物日期：2026-12-02。Windows / Node 22+ / World API 6。当前交付为发布前审核包；公开状态以 npm 与 GitHub 为准。

## R2.1.2 修复

九个叙事字段使用唯一白名单，checkedFields 按当前节点结构由程序生成；模型继续负责语义状态、逐字 evidence 和 reason。unsatisfied、uncertain、present 继续阻断，两次结构提交上限不变。

首选候选 REVIEW_OUTPUT_INVALID 持久化，备用候选 transient 后可跨重启恢复。提示词措辞兼容仅新增 v3-review-N / v3-rN-review-N；directions、selection、expand 不适用，DATA 变化仍阻断。历史 requestHash、attempts、reviewFailure 保留，不自动重新调用旧失败任务。

验收系统使用跨进程持久化预算授权账本，出站前原子预留请求/token/估算费用，损坏或写入失败停止出站；它不随产品包安装。

## 已有真实恢复证据

此前两次独立费用授权下，首选候选两次真实宿主工具提交被拒，REVIEW_OUTPUT_INVALID 正确持久化；备用请求由本地代理注入 HTTP 500，未转发给供应商。Coopanion 完全退出并重启后，普通重试零调用跳过首选；备用重新访问真实 DeepSeek，第一次提交被拒、第二次通过，validSubmissions=1、storyReady=true。

该恢复测试使用冻结的方向、筛选、展开夹具，没有重新生成完整故事计划。Harness 结果不等于未经替换的日常生产 World 端到端测试。

历史补验合计 11 次真实请求，输入 128,881 / 输出 5,353 token，估算 USD 0.0450879（非供应商最终结算），图片请求 0。本次发布收尾无新增模型或图片调用。

## 验证范围与限制

R2.1.2 基线 58 文件 509 项产品测试；预算 FakeUpstream 测试 15/15。P1/N1/N2/U1 是历史真实输出按新契约离线复核，不是本轮付费调用。最终回归新增精确标签测试，实际数量与最终 TGZ 安装、完整进程重启和 WebUI 记录见随附《正式发布候选验收报告》。安装验收采用 Coopanion 0.2.27 的未经替换生产 definition；0.2.12 本轮未验证，不宣称最低兼容版本。

本轮没有 Ark 生图，没有重新完成三段长途，没有实际等待 120 分钟。F20 实等两小时独立待验，不冒充已通过。默认每段仍 120 分钟，developmentTestMode 默认 false。

升级、凭证保留和完整备份回滚见 [UPGRADING.md](UPGRADING.md)；历史失败不会因升级自动恢复。问题跟踪：[Issue #7](https://github.com/oceanxuhaiao/Travel-Fish/issues/7)。
