package com.codejudge.mobile;

import android.app.Activity;
import android.content.*;
import android.graphics.*;
import android.graphics.drawable.GradientDrawable;
import android.net.Uri;
import android.Manifest;
import android.content.pm.PackageManager;
import android.os.Build;
import android.os.Bundle;
import android.view.*;
import android.webkit.*;
import android.widget.*;
import androidx.webkit.*;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import com.google.zxing.*;
import com.google.zxing.common.HybridBinarizer;
import java.io.InputStream;
import java.util.concurrent.*;
import java.util.regex.*;

@SuppressWarnings("deprecation")
public final class MainActivity extends Activity {
    private static final Pattern PAIR = Pattern.compile("CJ1:([a-f0-9]{24})@([0-9.]+)",Pattern.CASE_INSENSITIVE);
    /** 从配对码、包含配对码的下载链接或整段二维码文本中提取 [服务器标识, 地址]。 */
    private static String[] extractPair(CharSequence raw) {
        if (raw == null) return null;
        String text = raw.toString().trim();
        if (text.isEmpty()) return null;
        Matcher pair = PAIR.matcher(text);
        if (pair.find()) return new String[]{pair.group(1).toLowerCase(java.util.Locale.ROOT), pair.group(2)};
        try {
            String decoded = java.net.URLDecoder.decode(text, "UTF-8");
            pair = PAIR.matcher(decoded);
            if (pair.find()) return new String[]{pair.group(1).toLowerCase(java.util.Locale.ROOT), pair.group(2)};
        } catch (Exception ignored) { /* 非 URL 编码文本 */ }
        if (text.matches("[a-fA-F0-9]{24}")) return new String[]{text.toLowerCase(java.util.Locale.ROOT), ""};
        return null;
    }
    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private EditText code, address;
    private TextView status;
    private Button connect;
    private WebView web;
    private WebView offline;
    private WebViewAssetLoader assetLoader;
    private LinearLayout panel;
    private Network network;
    private int port;
    private boolean loading;
    private int retries;
    private final android.os.Handler timer = new android.os.Handler(android.os.Looper.getMainLooper());
    private final Runnable reconnect = () -> { if (web == null && !isDestroyed()) connect(); };
    private ValueCallback<Uri[]> upload;

    /** 全屏沉浸模式：隐藏状态栏与导航栏，从屏幕边缘滑动可临时显示，失去焦点返回后自动恢复。 */
    private void applyFullscreen() {
        Window window = getWindow();
        if (Build.VERSION.SDK_INT >= 28) {
            WindowManager.LayoutParams lp = window.getAttributes();
            lp.layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES;
            window.setAttributes(lp);
        }
        WindowCompat.setDecorFitsSystemWindows(window, false);
        WindowInsetsControllerCompat controller = WindowCompat.getInsetsController(window, window.getDecorView());
        controller.setSystemBarsBehavior(WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
        controller.hide(WindowInsetsCompat.Type.systemBars());
    }
    @Override public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (hasFocus && !isDestroyed()) applyFullscreen();
    }
    private void pastePair() {
        ClipboardManager clipboard = (ClipboardManager) getSystemService(CLIPBOARD_SERVICE);
        if (clipboard == null || !clipboard.hasPrimaryClip() || clipboard.getPrimaryClip() == null
            || clipboard.getPrimaryClip().getItemCount() == 0) {
            feedback(getString(R.string.err_clipboard_empty));
            return;
        }
        CharSequence raw = clipboard.getPrimaryClip().getItemAt(0).coerceToText(this);
        String value = raw == null ? "" : raw.toString().trim();
        String[] pair = extractPair(value);
        if (pair != null) {
            code.setText(pair[0]);
            if (!pair[1].isEmpty()) {
                address.setText(pair[1]);
                feedback(getString(R.string.status_clipboard_pasted));
                connect();
            } else {
                feedback(getString(R.string.status_clipboard_pasted));
            }
        } else {
            feedback(getString(R.string.err_clipboard_invalid));
        }
    }
    private int dp(int units) { return Math.round(units*getResources().getDisplayMetrics().density); }
    private GradientDrawable box(int color) {
        GradientDrawable background = new GradientDrawable();
        background.setColor(color); background.setCornerRadius(dp(12));
        return background;
    }
    private <T extends View> T add(T view, int top) {
        LinearLayout.LayoutParams layout = new LinearLayout.LayoutParams(-1,-2);
        layout.topMargin=dp(top);
        panel.addView(view,layout);
        return view;
    }
    private TextView label(String text, int size, int gap) {
        TextView t=add(new TextView(this),gap);
        t.setText(text); t.setTextSize(size); t.setTextColor(0xffe3ecf8);
        return t;
    }
    private EditText field(String hint) {
        EditText input=add(new EditText(this),8);
        input.setHint(hint); input.setHintTextColor(0xff91a5c0);input.setSingleLine();
        input.setTextColor(0xffe3ecf8);input.setTextSize(15);
        input.setBackground(box(0xff23334a)); input.setPadding(dp(14),dp(13),dp(14),dp(13));
        return input;
    }
    private Button button(String text,boolean primary,View.OnClickListener handler) {
        Button b=add(new Button(this),12);
        b.setText(text);b.setTextSize(16);b.setTextColor(primary?0xff0b203c:0xffd3e4ff);
        b.setBackground(box(primary?0xff83b8ff:0xff23334a));
        b.setOnClickListener(handler);return b;
    }
    private void requestAllPermissions() {
        java.util.List<String> wanted = new java.util.ArrayList<>();
        wanted.add(Manifest.permission.CAMERA);
        wanted.add(Manifest.permission.RECORD_AUDIO);
        wanted.add(Manifest.permission.ACCESS_FINE_LOCATION);
        wanted.add(Manifest.permission.ACCESS_COARSE_LOCATION);
        if (Build.VERSION.SDK_INT >= 33) {
            wanted.add(Manifest.permission.POST_NOTIFICATIONS);
            wanted.add(Manifest.permission.NEARBY_WIFI_DEVICES);
            wanted.add(Manifest.permission.READ_MEDIA_IMAGES);
            wanted.add(Manifest.permission.READ_MEDIA_VIDEO);
            wanted.add(Manifest.permission.READ_MEDIA_AUDIO);
        } else {
            wanted.add(Manifest.permission.READ_EXTERNAL_STORAGE);
        }
        java.util.List<String> missing = new java.util.ArrayList<>();
        for (String permission : wanted) {
            if (checkSelfPermission(permission) != PackageManager.PERMISSION_GRANTED) missing.add(permission);
        }
        if (!missing.isEmpty()) requestPermissions(missing.toArray(new String[0]), 9);
    }
    @Override public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] results) {
        super.onRequestPermissionsResult(requestCode, permissions, results);
    }
    private void feedback(String message) {status.setText(message);loading=false;connect.setEnabled(true);}
    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        applyFullscreen();
        getWindow().setStatusBarColor(0xff101827);
        getWindow().setNavigationBarColor(0xff101827);
        ScrollView scroll=new ScrollView(this);
        scroll.setFitsSystemWindows(true);
        scroll.setBackgroundColor(0xff101827);
        panel=new LinearLayout(this);panel.setOrientation(LinearLayout.VERTICAL);
        panel.setPadding(dp(24),dp(28),dp(24),dp(28));scroll.addView(panel);
        label("Code Judge",15,0).setTextColor(0xff8abaff);
        label(getString(R.string.connect_title),26,6).setTypeface(Typeface.DEFAULT_BOLD);
        status=label(getString(R.string.status_hint),15,18);
        status.setTextColor(0xffadbed7);
        label(getString(R.string.label_pair_code),15,26);
        code=field(getString(R.string.hint_pair_code));
        label(getString(R.string.label_address),15,18);
        address=field(getString(R.string.hint_address));
        connect=button(getString(R.string.connect_button),true,v->{retries=0;connect();});
        button(getString(R.string.import_qr),false,v->startActivityForResult(new Intent(Intent.ACTION_OPEN_DOCUMENT).setType("image/*").addCategory(Intent.CATEGORY_OPENABLE),1));
        button(getString(R.string.scan_qr),false,v->{
            try {startActivityForResult(new Intent(android.provider.MediaStore.ACTION_IMAGE_CAPTURE),2);}
            catch(ActivityNotFoundException e){feedback(getString(R.string.err_camera_unavailable));}
        });
        button(getString(R.string.paste_pair),false,v->pastePair());
        button(getString(R.string.open_offline),false,v->showOffline());
        label(getString(R.string.connect_note),14,22).setTextColor(0xffa9bed7);
        setContentView(scroll);
        assetLoader=new WebViewAssetLoader.Builder().addPathHandler("/assets/",new WebViewAssetLoader.AssetsPathHandler(this)).build();
        try {
            network=new Network(this);
            port=network.open();
        } catch(Exception e) {feedback(getString(R.string.err_ca_init));return;}
        requestAllPermissions();
        SharedPreferences saved=getSharedPreferences("pair",0);
        code.setText(saved.getString("id",""));
        address.setText(saved.getString("ip",""));
        if (!code.getText().toString().isEmpty()) connect();
        code.addTextChangedListener(new android.text.TextWatcher(){
            public void beforeTextChanged(CharSequence value,int start,int count,int after){}
            public void onTextChanged(CharSequence value,int start,int before,int count){}
            public void afterTextChanged(android.text.Editable value){
                String raw=value.toString().trim();
                String[] pair=extractPair(raw);
                if (pair != null && !pair[0].equals(raw)) {
                    code.post(()->{ code.setText(pair[0]); if (!pair[1].isEmpty()) address.setText(pair[1]); connect(); });
                }
            }
        });
    }
    private void connect() {
        if (loading || network==null || web!=null) return;
        timer.removeCallbacks(reconnect);
        String[] parsed=extractPair(code.getText().toString());
        if (parsed != null && !parsed[0].equals(code.getText().toString().trim())) {
            code.setText(parsed[0]);
            if (!parsed[1].isEmpty()) address.setText(parsed[1]);
        }
        String id=code.getText().toString().trim().toLowerCase(java.util.Locale.ROOT);
        String ip=address.getText().toString().trim();
        if (!ip.isEmpty() && !Network.privateIp(ip)) {feedback(getString(R.string.err_invalid_ip));return;}
        loading=true;connect.setEnabled(false);status.setText(getString(R.string.status_verifying));
        worker.execute(()->{
            try {
                String found=network.connect(id,ip);
                runOnUiThread(()->{
                    if(isDestroyed())return;
                    address.setText(found);
                    if (!WebViewFeature.isFeatureSupported(WebViewFeature.PROXY_OVERRIDE) ||
                        !WebViewFeature.isFeatureSupported(WebViewFeature.PROXY_OVERRIDE_REVERSE_BYPASS)) {
                        feedback(getString(R.string.err_webview_update));return;
                    }
                    ProxyConfig proxy=new ProxyConfig.Builder().addProxyRule("127.0.0.1:"+port)
                        .addBypassRule(Network.HOST).setReverseBypassEnabled(true).build();
                    ProxyController.getInstance().setProxyOverride(proxy,this::runOnUiThread,this::showPlatform);
                });
            } catch(Exception e){runOnUiThread(()->feedback(e.getMessage()));}
        });
    }
    private void showPlatform() {
        if(isDestroyed())return;
        feedback(getString(R.string.status_connected));
        web=new WebView(this);
        web.setFitsSystemWindows(true);
        WebSettings settings=web.getSettings();
        settings.setJavaScriptEnabled(true);settings.setDomStorageEnabled(true);
        settings.setAllowFileAccess(false);settings.setAllowContentAccess(false);
        settings.setCacheMode(WebSettings.LOAD_DEFAULT);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        web.setWebViewClient(new WebViewClient(){
            @Override public boolean shouldOverrideUrlLoading(WebView view,WebResourceRequest request){
                Uri uri=request.getUrl();
                if ("https".equals(uri.getScheme()) && Network.HOST.equals(uri.getHost())) return false;
                if(request.hasGesture() && ("https".equals(uri.getScheme()) || "mailto".equals(uri.getScheme()))) {
                    try {startActivity(new Intent(Intent.ACTION_VIEW,uri));}catch(ActivityNotFoundException ignored){}
                }
                return true;
            }
            @Override public void onPageFinished(WebView view,String url){
                if (view==web && url.startsWith(Network.URL)) retries=0;
            }
            @Override public void onReceivedSslError(WebView view,SslErrorHandler handler,android.net.http.SslError error){
                handler.cancel();
                view.post(()->{if(web==view) returnToPanel(getString(R.string.err_ssl));});
            }
            @Override public void onReceivedError(WebView view,WebResourceRequest request,WebResourceError error){
                if(request.isForMainFrame()) {
                    view.post(()->{
                        if (web!=view) return;
                        if (retries++<2) {
                            returnToPanel(getString(R.string.status_reconnecting));
                            timer.postDelayed(reconnect,2500);
                        } else returnToPanel(getString(R.string.err_network));
                    });
                }
            }
        });
        web.setWebChromeClient(new WebChromeClient(){
            @Override public boolean onShowFileChooser(WebView view,ValueCallback<Uri[]> callback,FileChooserParams params){
                if(upload!=null) upload.onReceiveValue(null);
                upload=callback;
                try {startActivityForResult(params.createIntent(),3);return true;}
                catch(ActivityNotFoundException e){upload=null;return false;}
            }
        });
        setContentView(web);
        applyFullscreen();
        web.loadUrl(Network.URL);
    }
    private void showOffline() {
        if (loading || web != null || offline != null) return;
        timer.removeCallbacksAndMessages(null);
        feedback(getString(R.string.status_offline_opening));
        WebView view = new WebView(this);
        view.setFitsSystemWindows(true);
        WebSettings settings = view.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setCacheMode(WebSettings.LOAD_DEFAULT);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        view.setWebViewClient(new WebViewClient() {
            @Override public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest request) {
                return assetLoader.shouldInterceptRequest(request.getUrl());
            }
            @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest request) {
                Uri uri = request.getUrl();
                return !("https".equals(uri.getScheme()) && "appassets.androidplatform.net".equals(uri.getHost())
                    && uri.getPath() != null && uri.getPath().startsWith("/assets/offline/"));
            }
            @Override public void onReceivedError(WebView v, WebResourceRequest request, WebResourceError error) {
                if (request.isForMainFrame()) {
                    v.post(() -> { if (offline == v) returnToPanel(getString(R.string.err_offline_open)); });
                }
            }
        });
        offline = view;
        setContentView(view);
        applyFullscreen();
        view.loadUrl("https://appassets.androidplatform.net/assets/offline/index.html");
    }
    private void returnToPanel(String text) {
        WebView oldWeb=web, oldOffline=offline; web=null; offline=null;
        if(oldWeb!=null){oldWeb.stopLoading();oldWeb.destroy();}
        if(oldOffline!=null){oldOffline.stopLoading();oldOffline.destroy();}
        ScrollView scroll=(ScrollView)panel.getParent();
        setContentView(scroll);feedback(text);
    }
    @Override public void onBackPressed(){
        if(offline!=null) returnToPanel(getString(R.string.status_returned));
        else if(web==null)super.onBackPressed();
        else if(web.canGoBack())web.goBack();
        else returnToPanel(getString(R.string.status_returned));
    }
    @Override protected void onActivityResult(int request,int result,Intent data){
        super.onActivityResult(request,result,data);
        if(request==3 && upload!=null){
            upload.onReceiveValue(WebChromeClient.FileChooserParams.parseResult(result,data));upload=null;return;
        }
        if(result!=RESULT_OK || data==null)return;
        worker.execute(()->{
            try {
                Bitmap image;
                if(request==2) image=(Bitmap)data.getExtras().get("data");
                else {
                    BitmapFactory.Options options=new BitmapFactory.Options();options.inJustDecodeBounds=true;
                    try(InputStream stream=getContentResolver().openInputStream(data.getData())){BitmapFactory.decodeStream(stream,null,options);}
                    options.inJustDecodeBounds=false; options.inSampleSize=1;
                    while(Math.max(options.outHeight,options.outWidth)/options.inSampleSize>1800) options.inSampleSize*=2;
                    try(InputStream stream=getContentResolver().openInputStream(data.getData())){image=BitmapFactory.decodeStream(stream,null,options);}
                }
                int w=image.getWidth(),h=image.getHeight();
                int[] pixels=new int[w*h];image.getPixels(pixels,0,w,0,0,w,h);image.recycle();
                String value=new MultiFormatReader().decode(new BinaryBitmap(new HybridBinarizer(new RGBLuminanceSource(w,h,pixels)))).getText();
                String[] scanned=extractPair(value);
                if(scanned==null)throw new IllegalArgumentException();
                runOnUiThread(()->{code.setText(scanned[0]); if (!scanned[1].isEmpty()) address.setText(scanned[1]); connect();});
            }catch(Exception e){runOnUiThread(()->feedback(getString(R.string.err_qr_invalid)));}
        });
    }
    @Override protected void onDestroy(){
        timer.removeCallbacksAndMessages(null);
        if(web!=null)web.destroy();
        if(offline!=null)offline.destroy();
        if(network!=null)network.close();
        worker.shutdownNow();
        super.onDestroy();
    }
}

