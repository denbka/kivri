package dev.nowpush

import android.app.Activity
import android.app.Application
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.view.View
import android.view.ViewTreeObserver
import com.facebook.react.ReactActivity

/**
 * Keep Android's starting window through the first React mount and optional reload.
 * Layout still runs. No pixels or user data are copied out of the window.
 */
internal class LaunchScreen(private val app: Application) : Application.ActivityLifecycleCallbacks {
    private val main = Handler(Looper.getMainLooper())
    private val deferDraw = ViewTreeObserver.OnPreDrawListener { false }
    private var decor: View? = null
    private val timeout = Runnable { release() }

    @Volatile
    var released = false
        private set

    init {
        app.registerActivityLifecycleCallbacks(this)
    }

    override fun onActivityResumed(activity: Activity) {
        if (released || decor != null || activity !is ReactActivity) return
        hold(activity)
    }

    private fun hold(activity: Activity) {
        val view = activity.window.decorView
        decor = view
        view.viewTreeObserver.addOnPreDrawListener(deferDraw)
        // The network budget is shorter. This watchdog also covers Hermes and a stuck JS bridge.
        main.postDelayed(timeout, 4000L)
    }

    fun finish() {
        main.post { release() }
    }

    private fun release() {
        if (released) return
        released = true
        app.unregisterActivityLifecycleCallbacks(this)
        main.removeCallbacks(timeout)
        decor?.let { view ->
            val observer = view.viewTreeObserver
            if (observer.isAlive) observer.removeOnPreDrawListener(deferDraw)
            view.invalidate()
        }
        decor = null
    }

    override fun onActivityDestroyed(activity: Activity) {
        if (decor != null && activity.window.peekDecorView() === decor) release()
    }

    override fun onActivityCreated(activity: Activity, savedInstanceState: Bundle?) = Unit
    override fun onActivityStarted(activity: Activity) = Unit
    override fun onActivityPaused(activity: Activity) = Unit
    override fun onActivityStopped(activity: Activity) = Unit
    override fun onActivitySaveInstanceState(activity: Activity, state: Bundle) = Unit
}
