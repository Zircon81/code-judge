import { Configuration, ConfigurationConstant, UIAbility } from '@kit.AbilityKit';
import { window } from '@kit.ArkUI';

export default class EntryAbility extends UIAbility {
  private applyColorMode(mode?: number): void {
    const dark = mode === ConfigurationConstant.ColorMode.COLOR_MODE_DARK;
    AppStorage.setOrCreate('colorMode', dark ? 'dark' : 'light');
    window.getLastWindow(this.context).then((win: window.Window) => {
      win.setWindowSystemBarProperties({
        statusBarColor: dark ? '#101827' : '#F4F7FB',
        statusBarContentColor: dark ? '#FFFFFF' : '#0F2137',
        navigationBarColor: dark ? '#101827' : '#F4F7FB',
        navigationBarContentColor: dark ? '#FFFFFF' : '#0F2137'
      }).catch(() => {});
    }).catch(() => {});
  }

  onCreate(): void {
    this.applyColorMode(this.context.config.colorMode);
  }

  onConfigurationUpdate(newConfig: Configuration): void {
    this.applyColorMode(newConfig.colorMode ?? this.context.config.colorMode);
  }

  onWindowStageCreate(stage: window.WindowStage): void {
    this.applyColorMode(this.context.config.colorMode);
    // 全屏沉浸布局：内容铺满整个屏幕，隐藏状态栏与导航栏（从屏幕边缘滑动可临时唤出）。
    try {
      const main = stage.getMainWindowSync();
      main.setWindowLayoutFullScreen(true).catch(() => {});
      main.setWindowSystemBarEnable([]).catch(() => {});
    } catch {
      /* 窗口能力不可用时保持默认布局。 */
    }
    try {
      stage.loadContent('pages/Index');
    } catch {
      /* 页面加载异常时由系统保持启动页。 */
    }
  }
}
