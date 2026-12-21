package com.codepushexample

import android.os.Bundle
import com.facebook.react.ReactActivity
import com.facebook.react.ReactActivityDelegate
import com.facebook.react.defaults.DefaultReactActivityDelegate
import java.util.UUID

class MainActivity : ReactActivity() {

  override fun getMainComponentName(): String = "CodePushExample"

  override fun createReactActivityDelegate(): ReactActivityDelegate =
      object : DefaultReactActivityDelegate(this, mainComponentName) {
        override fun getLaunchOptions() = Bundle().apply {
          if (!BuildConfig.DEBUG) {
            val prefs = getSharedPreferences("sample", MODE_PRIVATE)
            val id = prefs.getString("installationId", null) ?: UUID.randomUUID().toString().also {
              prefs.edit().putString("installationId", it).apply()
            }
            putString("installationId", id)
          }
        }
      }
}
