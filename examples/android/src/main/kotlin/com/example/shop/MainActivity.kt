package com.example.shop

import android.app.Activity
import android.os.Bundle
import android.widget.Button
import android.widget.LinearLayout
import io.github.pradyumnadp.bugtrail.android.Bugtrail

class MainActivity : Activity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val buttons = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            fitsSystemWindows = true
        }
        buttons.addView(button("Report a caught error") {
            try {
                Cart().add(null)
            } catch (e: IllegalArgumentException) {
                Bugtrail.captureException(e, mapOf("feature" to "cart"))
            }
        })
        buttons.addView(button("Crash") { Cart().pay() })
        setContentView(buttons)
    }

    private fun button(text: String, onClick: () -> Unit) = Button(this).apply {
        this.text = text
        setOnClickListener { onClick() }
    }
}

class Cart {
    fun add(product: String?) {
        requireNotNull(product) { "There is no such product" }
    }

    fun pay(): Unit = throw IllegalStateException("The cart is empty")
}
