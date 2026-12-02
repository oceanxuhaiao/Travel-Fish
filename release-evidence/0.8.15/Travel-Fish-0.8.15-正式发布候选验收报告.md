# Travel-Fish 0.8.15 正式发布候选验收报告

日期：2026-12-02（Asia/Shanghai）。结论：代码、文档、最终 TGZ 安装与重启已完成，可交独立审核；不等于已获发布批准。R21 已补齐真实 Core 分派的无费用只读工具调用，重启前后均有宿主 toolcalls 记录；以下单独说明本地固定响应驱动与真实模型的区别。

## 版本与基线

- 分支：release/0.8.15-issue7（仅本地）。Commit：e24e2d10bef3e1d262c23c504b5974f3e1578f35。
- Git Tree：7170868b2341e1189c5d6debba9697c68c41e6b7。原始整改基线 87358f9、R2.1.2 产品基线 28c54af 均存在，最终提交直接以 28c54af 为父提交。
- 完整 Patch 从 87358f9 生成，在独立 Git index 应用后 tree 与最终 tree 相同；另附仅本轮 final-only.patch。
- npm 0.8.15 查询返回 E404，latest=0.8.14；远端 main=cc6fe039f3ecb3d040d49e932fa0ee4d41e5e54a，无 v0.8.15 / release 分支。GitHub 最新 Release v0.8.14，Issue #7 仍 open。终检记录见 npm-version-check.txt、remote-refs.txt、releases-verified.json、issue7.json。未 push/tag/publish/Release/评论或关闭 Issue。

## 最小代码与文档

产品源码相对 28c54af 仅 story-checkpoint.ts 一行：新增兼容匹配 /^v3-(?:r\d+-)?review-\d+$/，旧 plan/short 规则原样保留。DATA 相同只容忍 review 说明措辞变化；方向/筛选/展开变化继续失败关闭。不删除检查点，不改变 requestHash、attempts、reviewFailure，不改变 StoryEngine、候选、七维、素材门禁、生图与计时。

新增 14 个参数化测试，专项共 24 项：4 个 v3 review 标签、4 个旧版标签均验证相同 DATA 保留旧请求与 DATA 变化阻断；6 个非 review 标签拒绝措辞漂移并验证检查点不变。原有持久化标记、跨引擎重载、缓存和额度用例保留。

五份正式文档已修订：真实恢复结果、费用估算边界、0.2.27 实测/0.2.12 未验证、历史失败行为、同部署升级与完整快照回滚；CHANGELOG 保留全部 R2/R2.1/R2.1.1/R2.1.2 历史。本轮回滚文档二次修订后重新生成并安装最终 TGZ，以下 final-1/final-2 均对应最终哈希，不再修改包内容。

## 回归与官方检查

| 验证 | 本轮结果 | 证据 |
|---|---|---|
| 全量产品测试 | 58 文件 / 523 项通过 | tests.log |
| StoryCheckpoint | 1 文件 / 24 项通过，新增 14 | checkpoint-tests.log |
| 预算 FakeUpstream | 15/15 通过 | budget-tests.log |
| 后端/前端类型 | 通过 | typecheck.log / typecheck-web.log |
| WebUI 构建 | 通过 | build.log |
| 官方 describe | 15 工具 / 5 事件 / 1 提示文档 | describe.log |
| 官方源码 check | 通过；首次标签请求超时 | check.log |
| 最终安装目录官方 check | 通过，标签已成功读取 | check-final-installed.log |

World API 6、默认配置 create 成功、2 面板、描述与工具参数一致。保留 experimental（兼容范围有限，尚有独立未验项目）；维护者添加 pal-ai-world 的提示完整保留，没有修改索引或自授官方标记。

## 最终产物

- TGZ：cortico-world-postcard-0.8.15.tgz，13033635 字节，76 文件。
- TGZ SHA256：94f69cb31b058c7034f0911283d02130f75b9de61d2e1e10d0c1d816c9f4f1e5。
- 源码 ZIP SHA256：41349e7bd0341ecd217f8b5b6f2bef8eb9c2e87b51b922a754078add0d3dec69。
- TGZ 每个文件与源码及独立解包、实际安装文件 SHA256 一致，0 不符；见 package-verification.json / TGZ-FILES.txt。
- 包含生产 src、dist、assets、describe；不含 tests/node_modules/.env、Harness、acceptance、budget ledger、FakeUpstream 或测试 profile。文本密钥形状扫描 0 命中，审计包未复制 profile 或正式用户数据。
- 源码 ZIP 为 git archive HEAD，含正常源码测试和开发脚本；它与生产 TGZ 用途不同。源码与完整 Patch 可独立重建同一 Git tree。

## 正式生产包安装与完整重启

Windows / Node v24.14.1 / Coopanion 0.2.27 / World API 6。独立 profile 位于 E:/zcdfy/postcard-0815-final/profile，与日常实例完全分离。全新种子部署未复制任何真实服务凭据，cloudEnabled=false、proactiveEnabled=false、recallEnabled=false、mailboxEnabled=false，developmentTestMode=false、minutes=120；安装与面板阶段宿主保持暂停，不发送聊天，不配置或调用付费服务；随后仅本地固定响应工具分派阶段按下述流程短暂继续 Core。

通过宿主自带 pnpm add 最终 TGZ 安装真实生产依赖，没有 link 开发源码或替换 definition。安装载入后与完整关闭进程树、同 profile 重启后均确认：postcard 唯一且 active，15 个工具的 description/parameters 与 describe.json 一致，loaded/spec=0.8.15、WebUI served，两个面板正常，开始旅行禁用，状态灯符合生成关闭状态。浏览器错误/警告记录为空。安装详情显示 cortico-world-postcard@0.8.15；该界面某处 latest 字段来自本地包，不作为 npm 已发布的证明。

最终安装后 PID 40840，Core shutdown 完成后关闭整个进程树；重启 PID 44876。最终核验后同样 shutdown 并退出进程树，浏览器标签已关闭。

使用真实运行中宿主的只读 API 检查相册 snapshot、配置 snapshot/check、World/工具/扩展/manifest/usage。两个阶段均 0 收藏、journey=null、trip=null、minutes=120、readyForTravel=false，successful.calls=0，无 host-tasks/生成请求、新旅行或图片。

**R21 真实 Core 分派补验通过**：最终生产包未改动，只在隔离 profile 添加 local-smoke 供应商，地址固定 http://127.0.0.1:18830；本地服务只返回固定的 postcard_status({})、postcard_list({}) 两个函数调用与结束消息，没有任何上游转发实现。用宿主正常控制台通道投递本地验收指令并继续 Core，真实 Core 分派到正式 postcard World，宿主 toolcalls.jsonl 写入两条成功回执；Core shutdown 后整个 PID 42500 进程树退出，同 profile 重启 PID 37900 后再执行一次。两轮共 4 条工具记录，callId 分别 local_smoke_1_0/1、local_smoke_2_0/1，mod=postcard，args={}，status 无旅程且不可出发、list=[]。生产 definition、tool handlers、包文件均未替换，也未直接伪造宿主提交或事件记录。

这里本地固定响应驱动属于离线协议测试，不是付费模型评审，也不是完整旅行。宿主 usage 新增 6 次 local-smoke 的本机请求（两轮各 3 次，均无真实 token 统计、无供应商计费）；不能把 usage.calls=6 写成真实模型 6 次，也不能说宿主用量计数全程保持 0。先前 final-1/final-2 安装面板阶段确为 0，最终 core-2 计数为 6 个纯本地请求。证据：core-toolcalls.json、core-driver-records.jsonl、core-driver.mjs、usage-core-2.json、worlds-core-2.json、tools-core-2.json；只读返回结构与 describe.json 的空参数一致。补充的独立 definition handler 检查保留为辅助证据，不再代替 Core 调用。最后隔离宿主、固定响应服务均已关闭。

首次环境准备曾因 Node strip-only 不支持宿主参数属性而未能创建 profile（包尚未进入安装）；改用宿主 tsx 加载器并采用 Windows file URL 后完成。补充工具检查首次未 open 本地存储，list 返回目录不存在；按正常 service.open/close 初始化后通过。均为验收脚本初始化问题，无产品修改，不隐瞒也不视作产品启动失败。

## 数据保护、升级与回滚

日常正式目录 config.json + postcard 业务文件 821 个，安装与重启全过程前后逐字节 SHA256 一致。只交付计数与 unchanged 比较结果，不包含用户数据或原文。未安装日常实例；任务书本轮禁止修改正式数据的明确边界优先于历史自动安装授权。

升级文档要求停宿主、确认无旅行/验证、完整备份 postcard 与 config、记录旧版、相同部署及 World ID postcard 安装完整依赖、重启检查收藏/图片哈希/短笺/未读/邮箱/旅行/检查点/失败标记/配置/凭证。回滚先备份当前数据，再恢复升级前整套数据与配置，安装旧版后核对，不混用新旧数据。

历史 reviewFailure 不会自动清除或重新付费调用。先本地零调用核查；仍不可恢复时须明确选择换一组故事方向，新批次保留旧候选与失败证据，可能产生文字费用，不自动生图或开始下一段。

## 各类证据边界

本轮离线产品 523 项、FakeUpstream 预算 15 项与最终正常生产包安装分开记录。既有 R2.1.2 真实恢复证据来自上轮冻结规划夹具的 Harness，不是本轮完整生产旅行：首选两次真实提交无效并持久化，备用本地 HTTP500 未转发，完整重启零调用跳过首选，备用两次提交后 storyReady=true。上轮两次独立授权累计 11 请求/128,881 输入/5,353 输出，估算 USD0.0450879，图片0；本轮没有新增模型/图片调用。上轮验收包 SHA256 为 190164b061a7a875cb6e330bbcfe8f85876f822cc10c250b417e247cfcafda8c；未复制原始模型请求和未交付故事内容到本审核包。

P1/N1/N2/U1 为历史真实输出的新契约离线复核，非新增付费样本。完整图片旅行未在本轮重做。F20 实等两小时未执行，保持未完成；0.2.12 未验证，不宣称最低兼容版本。正常桌面邮箱外部 Electron 进程本轮关闭，两个 WebUI 面板已验。

## 最终清单与建议

R01–R27 均已取得对应实现、文档、离线、安装、真实 Core 只读调用与重启证据。R24 指真实模型/图像费用为零，包含本机固定响应驱动 6 次的离线协议调用。F20 单独待验，不阻断定向修复。

建议将本包交 GPT 独立审核；本次候选准备阶段收尾。未启动 R2.1.3 或任何新整改阶段。正式发布仍需独立审核通过及用户明确授权，之后才 PR 合并、tag/Release/npm、核对下载哈希并回复关闭 Issue #7。
