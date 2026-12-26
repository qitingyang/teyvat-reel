# 开源许可登记

本目录是 TeyvatReel 多端开源许可声明的唯一真源。许可文本按许可证类型去重保存，组件登记与版权信息统一维护在 `registry.json`，各端产物由脚本生成，不手工修改。

## 目录结构

- `registry.json`：组件清单。记录名称、版本、生态、SPDX 许可证、许可证文本、版权声明、来源、作用域与目标平台。
- `texts/`：许可证全文。包含 MIT、ISC、BlueOak-1.0.0、Python-2.0、MPL-2.0、Apache-2.0、OFL-1.1，以及 DCloud HBuilderX 随附的 `AndroidThirdPartyNotices` 原文。
- 生成的产物不在此目录，见下文「生成产物」。

## 维护流程

1. 新增、升级或移除依赖后，先核对实际依赖树：
   - 桌面端：`pnpm --filter ./apps/desktop list --prod --depth Infinity`
   - Android 端：`pnpm --filter ./apps/mobile list --prod --depth Infinity`
   - Android 原生依赖：`apps/mobile/uni_modules/teyvat-media/utssdk/app-android/config.json`
2. 在 `registry.json` 登记组件，并把新许可证全文放入 `texts/`。许可证全文按类型去重，版权声明按组件保留。
3. 生成并检查：

   ```powershell
   pnpm notices:generate
   pnpm notices:check
   pnpm notices:audit
   ```

4. `notices:check` 与 `notices:audit` 已接入桌面打包和 Android 构建脚本，产物过期或依赖漏登会阻断构建。

## 生成产物

- `apps/desktop/THIRD_PARTY_NOTICES.txt`：桌面安装目录随包声明。
- `apps/desktop/LICENSE`：由根 `LICENSE` 同步，供 electron-builder 随包复制。
- `apps/mobile/static/licenses/LICENSE.txt`：Android 应用内的项目 MIT 许可证。
- `apps/mobile/static/licenses/THIRD_PARTY_NOTICES.txt`：Android 应用内的完整第三方声明。
- `apps/mobile/features/mobile-license-catalog.ts`：应用内「设置 → 开源许可」页面使用的数据。

## 规则

- 根 `LICENSE` 是项目自身 MIT 许可证的唯一真源；桌面端与移动端副本由生成器同步。
- MIT、Apache-2.0 等标准许可证只保存一份全文；每个组件单独保留版权声明。
- Electron 与 Chromium 的运行时许可由 electron-builder 自动放在安装目录，不重复嵌入声明文件。
- DCloud Android 第三方声明从 HBuilderX 的 `AndroidThirdPartyNotices` 原样纳入，不删减。iOS 端接入时，可在同一登记表中新增 `ios` 目标并纳入 `iOSThirdPartyNotices`。
- 《原神》角色视频、语音、元素动画与名片等素材不适用本目录的代码许可证，其权利归各自权利人所有。
