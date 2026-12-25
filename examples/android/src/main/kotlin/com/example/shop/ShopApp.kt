package com.example.shop

import android.app.Application
import io.github.pradyumnadp.bugtrail.BugtrailOptions
import io.github.pradyumnadp.bugtrail.android.Bugtrail

class ShopApp : Application() {
    override fun onCreate() {
        super.onCreate()
        Bugtrail.init(
            this,
            BugtrailOptions(BuildConfig.BUGTRAIL_URL, BuildConfig.BUGTRAIL_KEY)
                .setEnvironment(if (BuildConfig.DEBUG) "development" else "production"),
        )
    }
}
