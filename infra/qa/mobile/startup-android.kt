// Injected only into a disposable Release copy of the timer. API 29+.
internal var skipKivri = false

private fun android.app.Activity.observeTimer(token: String) {
    check(token.matches(Regex("[a-f0-9]{16}")))
    fun elapsed() = android.os.SystemClock.elapsedRealtime() - android.os.Process.getStartElapsedRealtime()
    val root = window.decorView
    val tags = listOf("timer-waiting", "timer-current", "timer-disabled")
    var first = 0L
    var screen = 0L
    var firstRequested = false
    var screenRequested = false
    var peak = 0L

    fun timerTag(): String? = tags.firstOrNull {
        val timer = root.findViewWithTag<android.view.View>(it)
        timer != null && timer.isShown && timer.width > 0 && timer.height > 0
    }

    root.viewTreeObserver.addOnPreDrawListener {
        if (!firstRequested) {
            firstRequested = true
            root.viewTreeObserver.registerFrameCommitCallback { first = elapsed() }
        }
        if (!screenRequested && timerTag() != null) {
            screenRequested = true
            root.viewTreeObserver.registerFrameCommitCallback {
                screen = elapsed()
                reportFullyDrawn()
            }
        }
        true
    }

    fun sample() {
        val now = elapsed()
        if (peak == 0L) {
            val line = java.io.File("/proc/self/status").useLines { rows ->
                rows.first { it.startsWith("VmHWM:") }
            }
            peak = line.substringAfter(":").trim().substringBefore(" ").toLong()
        }
        val state = timerTag()
        if (now < 8000 && (state == null || state == "timer-waiting" || screen == 0L)) {
            root.postDelayed({ sample() }, 100)
            return
        }
        android.util.Log.i("KivriCold", "$token $first $screen $peak $state")
    }
    root.postDelayed({ sample() }, maxOf(0L, 1500L - elapsed()))
}
