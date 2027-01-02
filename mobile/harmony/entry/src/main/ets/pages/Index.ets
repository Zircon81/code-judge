import { webview } from '@kit.ArkWeb';
import { abilityAccessCtrl, common, Permissions } from '@kit.AbilityKit';
import { preferences } from '@kit.ArkData';
import { scanBarcode, scanCore } from '@kit.ScanKit';
import { util } from '@kit.ArkTS';
import { connection } from '@kit.NetworkKit';
import { resolvePair, validIp } from './Network';

@Entry
@Component
struct Index {
  @StorageProp('colorMode') colorMode: string = 'light';
  @State serverId: string = '';
  @State address: string = '';
  @State status: string = '';
  @State busy: boolean = false;
  @State connected: boolean = false;
  @State loading: boolean = false;
  @State offline: boolean = false;
  private controller: webview.WebviewController = new webview.WebviewController();
  private offlineController: webview.WebviewController = new webview.WebviewController();
  private store?: preferences.Preferences;
  private ca: string = '';
  private timer: number = -1;
  private retries: number = 0;
  private reconnecting: boolean = false;
  private entry: string = 'https://code-judge.com/';
  private connectedAt: number = 0;
  private netListener?: connection.NetConnection;
  private onNetwork: (handle: connection.NetHandle) => void = () => {
    // 切换 Wi-Fi / 蜂窝网络后旧地址可能失效：稍等网络稳定，再重新校验并恢复连接。
    if (this.connected && !this.reconnecting && Date.now() - this.connectedAt > 2500) this.scheduleRecover();
  };

  private context(): common.UIAbilityContext {
    return this.getUIContext().getHostContext() as common.UIAbilityContext;
  }
  /** 读取本地化资源（base 英文，zh_CN / zh_TW 中文）。 */
  private tr(name: string): string {
    try {
      return this.context().resourceManager.getStringByNameSync(name);
    } catch {
      return name;
    }
  }
  private isDark(): boolean {
    return this.colorMode === 'dark';
  }
  private bg(): string {
    return this.isDark() ? '#101827' : '#F4F7FB';
  }
  private surface(): string {
    return this.isDark() ? '#23334A' : '#FFFFFF';
  }
  private lineColor(): string {
    return this.isDark() ? '#2B4160' : '#D6E2F1';
  }
  private titleColor(): string {
    return this.isDark() ? '#F3F7FF' : '#0F2137';
  }
  private textColor(): string {
    return this.isDark() ? '#E3ECF8' : '#1A2B41';
  }
  private subColor(): string {
    return this.isDark() ? '#BCD1EC' : '#475B75';
  }
  private hintColor(): string {
    return this.isDark() ? '#A9BED7' : '#52657E';
  }
  private brandColor(): string {
    return this.isDark() ? '#8ABAFF' : '#2563EB';
  }
  private primaryBg(): string {
    return this.isDark() ? '#83B8FF' : '#2563EB';
  }
  private primaryText(): string {
    return this.isDark() ? '#0B203C' : '#FFFFFF';
  }
  private secondaryText(): string {
    return this.isDark() ? '#D3E4FF' : '#1E3A8A';
  }
  private placeholder(): string {
    return this.isDark() ? '#91A5C0' : '#8296B0';
  }

  aboutToAppear(): void {
    const context = this.context();
    this.status = this.tr('status_hint');
    try {
      this.store = preferences.getPreferencesSync(context, {name:'pair'});
      this.ca = util.TextDecoder.create('utf-8').decodeToString(
        context.resourceManager.getRawFileContentSync('judge_ca.pem'));
      this.serverId = this.store.getSync('id','') as string;
      this.address = this.store.getSync('ip','') as string;
    } catch {
      /* 本地存储或内置证书不可用时按未配对状态继续，用户可手动重试。 */
    }
    try {
      this.netListener = connection.createNetConnection();
      this.netListener.register(() => {});
      this.netListener.on('netAvailable', this.onNetwork);
    } catch {
      /* 网络状态监听不可用时仍可手动重连。 */
    }
    this.requestPermissions();
    if (this.serverId) this.connect();
  }

  aboutToDisappear(): void {
    clearTimeout(this.timer);
    this.reconnecting = false;
    try {
      this.netListener?.unregister(() => {});
      this.netListener = undefined;
    } catch {
      /* Ignore unregister failures. */
    }
  }

  private requestPermissions(): void {
    const wanted: Permissions[] = [
      'ohos.permission.CAMERA',
      'ohos.permission.MICROPHONE',
      'ohos.permission.APPROXIMATELY_LOCATION'
    ];
    try {
      const manager = abilityAccessCtrl.createAtManager();
      manager.requestPermissionsFromUser(this.context(), wanted).catch(() => {
        /* 用户拒绝后仍可在系统设置中重新开启。 */
      });
    } catch {
      /* 权限模块不可用时不影响基本连接。 */
    }
  }

  private parse(value: string): boolean {
    const trimmed = value.trim();
    if (/^[a-f0-9]{24}$/i.test(trimmed)) {
      this.serverId = trimmed.toLowerCase();
      return true;
    }
    let match = /CJ1:([0-9a-f]{24})@([0-9.]+)/i.exec(trimmed);
    if (!match) {
      try {
        match = /CJ1:([0-9a-f]{24})@([0-9.]+)/i.exec(decodeURIComponent(trimmed));
      } catch {
        /* 非 URL 编码文本 */
      }
    }
    if (!match || !validIp(match[2])) return false;
    this.serverId = match[1].toLowerCase();
    this.address = match[2];
    return true;
  }

  private async scan(): Promise<void> {
    try {
      const result = await scanBarcode.startScanForResult(this.context(), {
        scanTypes: [scanCore.ScanType.QR_CODE], enableAlbum: true
      });
      if (this.parse(result.originalValue)) this.connect();
      else this.status = this.tr('status_invalid_pair');
    } catch {
      this.status = this.tr('status_scan_cancel');
    }
  }

  private paste(): void {
    this.status = this.tr('status_paste_hint');
    try {
      this.getUIContext().getFocusController().requestFocus('pairCodeInput');
    } catch {
      /* 聚焦失败时用户仍可长按配对码输入框粘贴。 */
    }
  }

  private async connect(): Promise<void> {
    if (this.busy) return;
    clearTimeout(this.timer);
    this.parse(this.serverId);
    const id = this.serverId.trim().toLowerCase();
    const address = this.address.trim();
    if (!/^[a-f0-9]{24}$/.test(id) || (address && !validIp(address))) {
      this.status = this.tr('status_check_fields');
      return;
    }
    this.busy = true;
    this.status = this.tr('status_searching');
    try {
      const ip = await resolvePair({ id:id, ip:address },this.ca);
      if (!ip) {
        this.status = this.tr('status_unreachable');
        return;
      }
      this.serverId = id;
      this.address = ip;
      this.store?.putSync('id',id);
      this.store?.putSync('ip',ip);
      await this.store?.flush();
      // 直接使用已校验的局域网 IP 访问：服务器证书包含该地址，避免域名映射初始化时机造成的偶发加载失败。
      this.entry = 'https://' + ip + '/';
      this.retries = 0;
      this.reconnecting = false;
      this.connectedAt = Date.now();
      this.loading = true;
      this.connected = true;
    } catch {
      this.status = this.tr('status_connect_failed');
    } finally {
      this.busy = false;
    }
  }

  private scheduleRecover(): void {
    if (!this.connected || this.reconnecting) return;
    this.reconnecting = true;
    this.retries++;
    this.loading = true;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.recover(), 400);
  }

  private async recover(): Promise<void> {
    if (!this.connected) {
      this.reconnecting = false;
      return;
    }
    try {
      const ip = await resolvePair({ id: this.serverId, ip: this.address }, this.ca);
      if (!this.connected) {
        this.reconnecting = false;
        return;
      }
      if (ip) {
        if (ip !== this.address) {
          this.address = ip;
          this.entry = 'https://' + ip + '/';
          this.store?.putSync('ip', ip);
          this.store?.flush();
        }
        this.reconnecting = false;
        this.loading = true;
        this.controller.loadUrl(this.entry);
        return;
      }
    } catch {
      /* 走下方重试与失败回退。 */
    }
    this.reconnecting = false;
    if (this.retries < 3) {
      this.timer = setTimeout(() => this.scheduleRecover(), 600);
    } else {
      this.disconnect(this.tr('status_disconnected'));
    }
  }

  private disconnect(reason:string): void {
    clearTimeout(this.timer);
    this.connected = false;
    this.loading = false;
    this.reconnecting = false;
    this.status = reason;
  }

  private openOffline(): void {
    this.loading = true;
    this.offline = true;
  }

  onBackPress(): boolean {
    if (this.offline) {
      this.offline = false;
      this.loading = false;
      this.status = this.tr('status_returned');
      return true;
    }
    if (!this.connected) return false;
    try {
      if (this.controller.accessBackward()) this.controller.backward();
      else this.disconnect(this.tr('status_returned'));
    } catch {
      this.disconnect(this.tr('status_returned'));
    }
    return true;
  }

  build() {
    if (this.offline) {
      Stack({ alignContent: Alignment.Top }) {
        Web({ src: $rawfile('offline/index.html'), controller: this.offlineController })
          .width('100%').height('100%')
          .backgroundColor(this.isDark() ? '#0B1220' : '#FFFFFF')
          .javaScriptAccess(true).domStorageAccess(true)
          .fileAccess(true).mixedMode(MixedMode.None)
          .cacheMode(CacheMode.Default)
          .darkMode(WebDarkMode.Auto)
          .forceDarkAccess(false)
          .onPageEnd(() => {
            this.loading = false;
          })
          .onErrorReceive((event:OnErrorReceiveEvent) => {
            if (event.request.isMainFrame()) {
              this.loading = false;
              this.offline = false;
              this.status = this.tr('status_offline_failed');
            }
          })
        if (this.loading) {
          Row({ space: 8 }) {
            LoadingProgress().width(16).height(16).color(this.brandColor())
            Text(this.tr('loading_offline')).fontSize(13).fontColor(this.titleColor())
          }
          .padding({ left: 14, right: 14, top: 7, bottom: 7 })
          .margin({ top: 10 })
          .backgroundColor(this.isDark() ? '#1B2A41' : '#FFFFFF')
          .borderRadius(18)
          .border({ width: 1, color: this.lineColor() })
        }
      }.width('100%').height('100%').backgroundColor(this.bg())
    } else if (this.connected) {
      Stack({ alignContent: Alignment.Top }) {
        Web({ src: this.entry, controller:this.controller })
          .width('100%').height('100%')
          .backgroundColor(this.isDark() ? '#0B1220' : '#FFFFFF')
          .javaScriptAccess(true).domStorageAccess(true)
          .fileAccess(false).mixedMode(MixedMode.None)
          .cacheMode(CacheMode.Default)
          .darkMode(WebDarkMode.Auto)
          .forceDarkAccess(false)
          .onSslErrorEventReceive((event:OnSslErrorEventReceiveEvent) => {
            // 连接阶段已用内置 CA 校验证书与服务器标识，允许 Web 组件继续加载该站点。
            event.handler.handleConfirm();
          })
          .onPageBegin((event:OnPageBeginEvent) => {
            if (event.url.startsWith(this.entry)) this.loading = true;
          })
          .onPageEnd((event:OnPageEndEvent) => {
            if (event.url.startsWith(this.entry)) {
              this.retries = 0;
              this.loading = false;
              this.reconnecting = false;
            }
          })
          .onErrorReceive((event:OnErrorReceiveEvent) => {
            if (event.request.isMainFrame() && this.connected) this.scheduleRecover();
          })
        if (this.loading) {
          Row({ space: 8 }) {
            LoadingProgress().width(16).height(16).color(this.brandColor())
            Text(this.tr('loading_platform')).fontSize(13).fontColor(this.titleColor())
          }
          .padding({ left: 14, right: 14, top: 7, bottom: 7 })
          .margin({ top: 10 })
          .backgroundColor(this.isDark() ? '#1B2A41' : '#FFFFFF')
          .borderRadius(18)
          .border({ width: 1, color: this.lineColor() })
        }
      }.width('100%').height('100%').backgroundColor(this.bg())
    } else {
      Scroll() {
        Column({ space: 16 }) {
          Text('Code Judge').fontSize(16).fontColor(this.brandColor())
          Text(this.tr('title_connect')).fontSize(26).fontWeight(FontWeight.Bold).fontColor(this.titleColor())
          Text(this.status).fontSize(15).fontColor(this.subColor()).lineHeight(23)
          Text(this.tr('label_pair')).fontSize(15).fontColor(this.textColor()).margin({top:10})
          TextInput({text:this.serverId,placeholder:this.tr('hint_pair')})
            .id('pairCodeInput')
            .height(52).fontColor(this.textColor()).backgroundColor(this.surface())
            .placeholderColor(this.placeholder())
            .border({ width: 1, color: this.lineColor() }).borderRadius(12)
            .enabled(!this.busy)
            .onChange((value:string) => { this.serverId = value; this.parse(value); })
            .onPaste((content:string, event:PasteEvent) => {
              if (this.parse(content)) {
                if (event.preventDefault) event.preventDefault();
                this.status = this.tr('status_clipboard_pasted');
                this.connect();
              }
            })
          Text(this.tr('label_address')).fontSize(15).fontColor(this.textColor())
          TextInput({text:this.address,placeholder:this.tr('hint_address')})
            .height(52).fontColor(this.textColor()).backgroundColor(this.surface())
            .placeholderColor(this.placeholder())
            .border({ width: 1, color: this.lineColor() }).borderRadius(12)
            .enabled(!this.busy)
            .onChange((value:string) => { this.address = value; })
          Button(this.busy ? this.tr('button_connecting') : this.tr('button_connect')).width('100%').height(50).borderRadius(12)
            .backgroundColor(this.primaryBg()).fontColor(this.primaryText()).enabled(!this.busy)
            .onClick(() => { this.retries = 0; this.connect(); })
          Button(this.tr('button_scan')).width('100%').height(50).borderRadius(12)
            .backgroundColor(this.surface()).fontColor(this.secondaryText())
            .border({ width: 1, color: this.lineColor() }).enabled(!this.busy)
            .onClick(() => this.scan())
          Button(this.tr('button_paste')).width('100%').height(50).borderRadius(12)
            .backgroundColor(this.surface()).fontColor(this.secondaryText())
            .border({ width: 1, color: this.lineColor() }).enabled(!this.busy)
            .onClick(() => this.paste())
          Button(this.tr('button_offline')).width('100%').height(50).borderRadius(12)
            .backgroundColor(this.surface()).fontColor(this.secondaryText())
            .border({ width: 1, color: this.lineColor() }).enabled(!this.busy)
            .onClick(() => this.openOffline())
          Text(this.tr('note_network'))
            .fontSize(14).fontColor(this.hintColor()).lineHeight(22)
          Text(this.tr('note_offline'))
            .fontSize(13).fontColor(this.hintColor()).lineHeight(20)
        }.alignItems(HorizontalAlign.Start).width('100%').padding(24)
      }.width('100%').height('100%').align(Alignment.Top).backgroundColor(this.bg())
    }
  }
}
