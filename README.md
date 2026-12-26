<p align="center">
  <img src="./apps/desktop/build/icon.png" alt="TeyvatReel 图标" width="128">
</p>

# TeyvatReel

**TeyvatReel（提瓦特映画）** 是一个 Windows 桌面端与 Android 移动端双端本地视频创作工具，用于把自行准备的《原神》角色片段剪成 **「各元素最喜欢的角色」** 合集。

配置项目与旅行者，调整时间线，在本地完成预览、音频处理和 MP4 导出。工具不内置、不下载素材。

> 本仓库只包含应用源码、配置与许可文件，不包含角色视频、角色语音、元素动画、BGM 或名片等素材。

仓库采用 pnpm workspace：`apps/desktop` 为 Electron 桌面端，`apps/mobile` 为 uni-app x Android 端，`packages/` 存放两端共享的领域模型、项目格式与平台契约。

## 主要功能

- **项目与旅行者**：按人数档位创建项目，配置每位旅行者的展示信息。
- **素材整理**：使用自备的角色片段、角色语音、元素动画和 BGM，也可添加自定义角色。
- **时间线与预览**：预览画面和声音，调整元素段落、角色批次、卡片间距与背景音乐。
- **视频导出**：导出 MP4，可选分辨率、帧率和画质档位；Android 端成片保存到系统相册。

## 素材目录约定

桌面端在「设置 → 素材包目录」中选择素材包根目录；Android 端通过系统文件选择器授权素材文件。两端都固定读取以下子目录，素材包本身只读，不会修改、移动或重命名其中的文件。

```text
素材包/
├─ 角色片段/
│  └─ <角色名>.mp4
├─ 角色语音/
│  └─ <角色名>.mp3
├─ 元素动画/
│  ├─ 风.mp4
│  ├─ 火.mp4
│  ├─ 岩.mp4
│  ├─ 雷.mp4
│  ├─ 草.mp4
│  ├─ 水.mp4
│  └─ 冰.mp4
└─ BGM/
   └─ <名称>.mp3
```

- `角色片段/`：文件名（不含扩展名）需与角色名一致；其他角色可在「设置 → 自定义角色与语音」中添加，并提供 MP4 片段和 MP3 语音。
- `角色语音/`：可选，语音文件名需与角色名一致。
- `元素动画/`：可选，使用七个元素名命名 MP4 文件。
- `BGM/`：可选，放入 MP3 文件后可在项目中选择背景音乐并调整音量。

## 本地数据

素材包保留在原位置，项目数据、设置和自定义角色库保存在本机。桌面端可在设置中选择项目数据目录与默认导出目录。应用无账号、无后端、无遥测。

## 下载与反馈

桌面端安装版与免安装版发布在 [GitHub Releases](https://github.com/qitingyang/teyvat-reel/releases)。使用问题与建议可提交至 [Issues](https://github.com/qitingyang/teyvat-reel/issues)，版本变更见 [CHANGELOG.md](./CHANGELOG.md)。

## 许可证与声明

本仓库的代码与文档采用 [MIT](./LICENSE) 许可证。许可登记、许可证文本与生成规则见 [licenses/README.md](./licenses/README.md)。

- 桌面端：安装目录中的 [`THIRD_PARTY_NOTICES.txt`](./apps/desktop/THIRD_PARTY_NOTICES.txt) 汇总第三方组件与字体许可；Electron 与 Chromium 的运行时许可文件由 electron-builder 一并保留。
- Android 端：应用内「设置 → 开源许可」可查看第三方组件、DCloud Android 运行时声明与许可证全文。

TeyvatReel 是非官方的独立项目，与米哈游（miHoYo）、HoYoverse 及其关联公司不存在隶属、赞助、认可或合作关系，也未获得其授权。《原神》及相关名称、商标、游戏内容与素材的权利归各自权利人所有。本项目的许可证仅适用于代码与文档，不适用于使用者自行提供的素材。
