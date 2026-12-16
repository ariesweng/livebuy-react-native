package tv.livebuy.rn

// moderation-terms-persistence-rn-core — 條款同意（留言檢舉與封鎖）的裝置層級讀寫邏輯。
//
// 儲存位置與 Android view-model（`SharedPrefsModerationTermsStore`）逐字相同：SharedPreferences 檔
// `lb_sdk_prefs`、key `lb_moderation_terms_accepted`，所以 RN host 與原生 view-model 讀到同一份資料。
//
// 刻意零 Android／零 SDK 相依：存取介面是最小的 [Store]，由 [LivebuyRNModule] 以 `SharedPreferences`
// 包一層實作；這裡只決定「讀不到 → false」「讀取丟例外 → false」「寫入結果原樣回報」，因此可在純 JVM
// 單元測試（ModerationTermsPrefsTest，經 jvm-test project）。
internal object ModerationTermsPrefs {
    const val PREFS_NAME = "lb_sdk_prefs"
    const val KEY = "lb_moderation_terms_accepted"

    /** 最小的 key-value 存取介面（`putBoolean` 回傳是否寫入成功，對應 `SharedPreferences.Editor.commit()`）。 */
    interface Store {
        fun getBoolean(key: String, default: Boolean): Boolean
        fun putBoolean(key: String, value: Boolean): Boolean
    }

    fun read(store: Store): Boolean =
        try {
            store.getBoolean(KEY, false)
        } catch (_: Throwable) {
            false
        }

    fun write(store: Store, accepted: Boolean): Boolean =
        try {
            store.putBoolean(KEY, accepted)
        } catch (_: Throwable) {
            false
        }
}
