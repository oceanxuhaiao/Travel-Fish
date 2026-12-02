# 旅行大肥鱼 0.8.15-issue7.2.1.2

审核候选日期：2026-12-02。Windows / Coopanion，Node22+，World API6。尚未公开发布。

## R2.1.2 定向整改内容

- **字段清单归程序**：九个叙事字段使用唯一白名单，程序按当前节点结构生成 `checkedFields`；模型不再输出该机械清单。
- **语义责任不变**：模型仍需给出每个素材条件在对应节点的 `status`、逐字 `evidence` 和 `reason`；`unsatisfied`、`uncertain`、`present` 继续阻断。
- **旧输出安全复核**：上一轮真实备用评审的两份提交在新规则下通过结构校验，说明失败确由字段清单机械差异造成；首选的两份空壳提交仍失败关闭。
- **预算硬门禁**：验收代理使用跨进程、跨 profile 的持久化授权账本，请求前原子预留请求数、输入/输出 token 与估算费用；网络失败仍计数，账本损坏或写入失败停止出站。

## 验证与限制

离线测试、两端类型、WebUI 构建与官方检查结果以本交付包为准。恢复链使用真实 `TravelService`、`StoryEngine` 和 `HostModelBridge`，宿主由 `FakeHost` 驱动；预算测试使用本地 FakeUpstream。本轮未进行新的真实模型调用、未生图、未安装日常实例、未 push、未发布。

真实模型备用候选恢复、真实 Windows / Coopanion 重启和新的授权预算仍是正式发布前独立门槛。每趟仍等待 **120分钟（2小时）**；长途每段仍单独确认。未增加自动旅行、自动重试、自动换候选或自动跳时。

问题跟踪：https://github.com/oceanxuhaiao/Travel-Fish/issues/7
