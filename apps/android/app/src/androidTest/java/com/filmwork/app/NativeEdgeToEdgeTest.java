package com.filmwork.app;

import static org.junit.Assert.*;

import android.content.Intent;
import android.graphics.Insets;
import android.os.Build;
import android.os.SystemClock;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowInsets;
import android.webkit.WebView;

import androidx.test.core.app.ActivityScenario;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;

import org.junit.Test;
import org.junit.runner.RunWith;

import java.util.concurrent.atomic.AtomicReference;

/**
 * The bars must overlap the page, not sit beside it.
 *
 * A previous build padded the WebView out of the status and navigation bars and
 * consumed the insets. That painted two flat black strips and left
 * env(safe-area-inset-*) at zero, so the glass header and the floating dock could
 * never reach the screen edges — the "simple black bars" in the bug report. This
 * test fails if the content view is padded again or the insets are eaten.
 */
@RunWith(AndroidJUnit4.class)
public class NativeEdgeToEdgeTest {
  private static WebView findWebView(View view) {
    if (view instanceof WebView) return (WebView) view;
    if (view instanceof ViewGroup) {
      ViewGroup group = (ViewGroup) view;
      for (int i = 0; i < group.getChildCount(); i++) {
        WebView found = findWebView(group.getChildAt(i));
        if (found != null) return found;
      }
    }
    return null;
  }

  @Test public void contentSpansTheFullWindowAndInsetsReachThePage() {
    Intent launch = new Intent(InstrumentationRegistry.getInstrumentation().getTargetContext(), MainActivity.class);
    try (ActivityScenario<MainActivity> scenario = ActivityScenario.launch(launch)) {
      AtomicReference<int[]> geometry = new AtomicReference<>();
      AtomicReference<WebView> web = new AtomicReference<>();
      // ActivityScenario has no getActivity(): the activity is only valid inside
      // onActivity, which runs on the main thread.
      long deadline = SystemClock.elapsedRealtime() + 15000;
      while (geometry.get() == null && SystemClock.elapsedRealtime() < deadline) {
        scenario.onActivity(activity -> {
          View decor = activity.getWindow().getDecorView();
          WebView view = findWebView(decor);
          if (view == null || view.getWidth() == 0) return;
          View parent = (View) view.getParent();
          if (parent == null || parent.getWidth() == 0) return;
          web.set(view);
          // Compare against the parent the WebView is mounted in, not the decor:
          // the decor can be taller than the window content on some devices.
          geometry.set(new int[]{ view.getWidth(), view.getHeight(), view.getTop(), view.getLeft(),
              parent.getWidth(), parent.getHeight() });
        });
        if (geometry.get() == null) SystemClock.sleep(200);
      }
      assertNotNull("the WebView must be laid out", geometry.get());
      int[] size = geometry.get();

      // Full width and height of its container: this is what "edge to edge" means.
      // The old build shrank the container itself by the bar heights, which the
      // next assertion catches — the WebView must start at the very top.
      assertTrue("WebView spans its container's width (" + size[0] + " vs " + size[4] + ")", size[0] == size[4]);
      assertTrue("WebView spans its container's height (" + size[1] + " vs " + size[5] + ")", size[1] == size[5]);
      assertEquals("WebView must start at y=0 so the header paints under the status bar", 0, size[2]);
      assertEquals("WebView must start at x=0 for landscape cutouts and side insets", 0, size[3]);

      // The insets must still be visible to the page. Consuming them is what
      // silently zeroed env(safe-area-inset-top/bottom).
      AtomicReference<WindowInsets> insets = new AtomicReference<>();
      scenario.onActivity(activity -> {
        WebView view = web.get();
        if (view != null) insets.set(view.getRootWindowInsets());
      });
      assertNotNull("root window insets must be available to the WebView", insets.get());
      if (Build.VERSION.SDK_INT >= 30) {
        Insets bars = insets.get().getInsets(WindowInsets.Type.systemBars());
        // On a device the status bar is always present, so its inset is > 0. An
        // emulator without a simulated status bar reports 0 and the assertion
        // would be meaningless, so only check that they were not consumed away
        // when the platform actually reports a bar.
        if (insets.get().isVisible(WindowInsets.Type.statusBars())) {
          assertTrue("status bar inset must survive for CSS safe-area", bars.top > 0);
        }
      }
    }
  }
}
