package com.shifen.exam;

import android.graphics.Color;
import android.view.Window;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * 让 Android 原生窗口背景跟随网页主题。
 *
 * Capacitor 的 SystemBars 在较旧 WebView 上会把 WebView 内缩，状态栏/手势条区域露出的是
 * Activity 的窗口背景；如果固定成深色，浅色主题下会出现一条深色顶栏，反之深色主题下会露出白条。
 * 这里提供一个最小的原生方法，主题切换时把窗口背景设成与顶部栏一致的颜色，
 * 再配合 SystemBars.setStyle() 切换系统图标明暗，实现两个主题都无缝。
 */
@CapacitorPlugin(name = "SystemChrome")
public class SystemChromePlugin extends Plugin {

    @PluginMethod
    public void setWindowBackground(PluginCall call) {
        final String color = call.getString("color", "#13261F");
        getActivity().runOnUiThread(() -> {
            try {
                int parsed = Color.parseColor(color);
                Window window = getActivity().getWindow();
                if (window != null) {
                    window.getDecorView().setBackgroundColor(parsed);
                }
                call.resolve();
            } catch (Exception e) {
                call.reject("Unable to set window background", e);
            }
        });
    }
}
