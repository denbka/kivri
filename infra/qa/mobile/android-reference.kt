package dev.nowpush

import com.hotupdater.BsdiffPatch

// Compiled only against the pinned external test control, never in the app.
fun main(args: Array<String>) = exercise(args) { base, patch, target ->
    BsdiffPatch.apply(base, patch, target)
}
